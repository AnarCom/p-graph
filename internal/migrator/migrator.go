package migrator

import (
	"database/sql"
	"embed"
	"errors"
	"fmt"
	"io/fs"

	"github.com/AnarCom/p-graph/migrations"
	"github.com/golang-migrate/migrate/v4"
	"github.com/golang-migrate/migrate/v4/database/postgres"
	"github.com/golang-migrate/migrate/v4/source"
	"github.com/golang-migrate/migrate/v4/source/iofs"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/stdlib"
)

type Migrator struct {
	srcDriver source.Driver
}

func NewMigrator(sqlFiles embed.FS, dirName string) (*Migrator, error) {
	d, err := iofs.New(sqlFiles, dirName)
	if err != nil {
		return nil, fmt.Errorf("open sql files: %w", err)
	}
	return &Migrator{
		srcDriver: d,
	}, nil
}

func (m *Migrator) Apply(db *sql.DB) (err error) {
	driver, err := postgres.WithInstance(db, &postgres.Config{})
	if err != nil {
		return fmt.Errorf("create db instance: %w", err)
	}

	migrator, err := migrate.NewWithInstance("migration_embeded_sql_files", m.srcDriver, "psql_db", driver)
	if err != nil {
		return fmt.Errorf("create migration: %w", err)
	}

	defer func() {
		if drvErr := driver.Close(); drvErr != nil {
			err = errors.Join(err, fmt.Errorf("close db driver: %w", drvErr))
		}
	}()

	defer func() {
		if srcErr := m.srcDriver.Close(); srcErr != nil {
			err = errors.Join(err, fmt.Errorf("close migrations source: %w", srcErr))
		}
	}()

	if err = migrator.Up(); err != nil && !errors.Is(err, migrate.ErrNoChange) {
		return fmt.Errorf("apply migrations: %w", err)
	}

	return nil
}

func Apply(dsn string) error {
	m, err := NewMigrator(migrations.FS, ".")
	if err != nil {
		return fmt.Errorf("create migrator: %w", err)
	}

	cfg, err := pgx.ParseConfig(dsn)
	if err != nil {
		return fmt.Errorf("parse database url: %w", err)
	}

	db := stdlib.OpenDB(*cfg)
	db.SetMaxOpenConns(1)
	defer db.Close()

	if err := m.Apply(db); err != nil {
		return fmt.Errorf("apply migrations: %w", err)
	}

	if err := applySeeds(cfg); err != nil {
		return fmt.Errorf("apply seeds: %w", err)
	}

	return nil
}

func applySeeds(cfg *pgx.ConnConfig) error {
	db := stdlib.OpenDB(*cfg)
	db.SetMaxOpenConns(1)
	defer db.Close()

	entries, err := fs.ReadDir(migrations.FS, "seed")
	if err != nil {
		return fmt.Errorf("read seed dir: %w", err)
	}

	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		query, err := migrations.FS.ReadFile("seed/" + entry.Name())
		if err != nil {
			return fmt.Errorf("read seed file %s: %w", entry.Name(), err)
		}
		if _, err := db.Exec(string(query)); err != nil {
			return fmt.Errorf("exec seed file %s: %w", entry.Name(), err)
		}
	}

	return nil
}
