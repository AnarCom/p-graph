package s3

import (
	"context"
	"fmt"
	"io"
	"log/slog"

	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/credentials"

	"github.com/AnarCom/p-graph/internal/storage"
)

type ObjectStorage struct {
	client *minio.Client
	bucket string
}

func NewObjectStorage(endpoint, accessKey, secretKey, bucket string, useSSL bool) (*ObjectStorage, error) {
	client, err := minio.New(endpoint, &minio.Options{
		Creds:  credentials.NewStaticV4(accessKey, secretKey, ""),
		Secure: useSSL,
	})
	if err != nil {
		slog.Error("s3 storage: create client", "endpoint", endpoint, "error", err)
		return nil, fmt.Errorf("create object storage: %w", storage.ErrStorage)
	}
	return &ObjectStorage{client: client, bucket: bucket}, nil
}

func (s *ObjectStorage) EnsureBucket(ctx context.Context) error {
	exists, err := s.client.BucketExists(ctx, s.bucket)
	if err != nil {
		slog.Error("s3 storage: check bucket", "bucket", s.bucket, "error", err)
		return fmt.Errorf("ensure bucket: %w", storage.ErrStorage)
	}
	if !exists {
		if err := s.client.MakeBucket(ctx, s.bucket, minio.MakeBucketOptions{}); err != nil {
			slog.Error("s3 storage: create bucket", "bucket", s.bucket, "error", err)
			return fmt.Errorf("ensure bucket: %w", storage.ErrStorage)
		}
	}
	return nil
}

func (s *ObjectStorage) Put(ctx context.Context, key, contentType string, r io.Reader, size int64) error {
	if _, err := s.client.PutObject(ctx, s.bucket, key, r, size, minio.PutObjectOptions{
		ContentType: contentType,
	}); err != nil {
		slog.Error("s3 storage: put object", "bucket", s.bucket, "key", key, "error", err)
		return fmt.Errorf("put object: %w", storage.ErrStorage)
	}
	return nil
}

func (s *ObjectStorage) Remove(ctx context.Context, key string) error {
	if err := s.client.RemoveObject(ctx, s.bucket, key, minio.RemoveObjectOptions{}); err != nil {
		slog.Error("s3 storage: remove object", "bucket", s.bucket, "key", key, "error", err)
		return fmt.Errorf("remove object: %w", storage.ErrStorage)
	}
	return nil
}

func (s *ObjectStorage) Get(ctx context.Context, key string) (io.ReadCloser, error) {
	object, err := s.client.GetObject(ctx, s.bucket, key, minio.GetObjectOptions{})
	if err != nil {
		slog.Error("s3 storage: get object", "bucket", s.bucket, "key", key, "error", err)
		return nil, fmt.Errorf("get object: %w", storage.ErrStorage)
	}
	return object, nil
}

func (s *ObjectStorage) Exists(ctx context.Context, key string) (bool, error) {
	_, err := s.client.StatObject(ctx, s.bucket, key, minio.StatObjectOptions{})
	if err == nil {
		return true, nil
	}
	response := minio.ToErrorResponse(err)
	if response.Code == "NoSuchKey" || response.Code == "NoSuchObject" || response.Code == "NotFound" {
		return false, nil
	}
	return false, fmt.Errorf("check object: %w", storage.ErrStorage)
}
