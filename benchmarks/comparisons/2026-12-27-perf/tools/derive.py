"""Derive acceptance and publication metrics from raw A/B evidence (Python 3.9+)."""
import argparse
import collections
import gzip
import json
import pathlib
import shlex

from summarize import rows, stats, ts


def derive(root):
    raw = root / 'raw'
    measured = {r['run_id']: r for r in rows(raw, 'runs') if r['phase'] != 'smoke'}
    creates = collections.defaultdict(list)
    for r in rows(raw, 'http'):
        if r['label'] == 'run_create' and r['phase'] != 'smoke':
            creates[r['phase']].append(r)
    publication = []
    log = raw / 'scheduler.log'
    if not log.exists():
        log = log.with_suffix('.log.gz')
    opener = gzip.open if log.suffix == '.gz' else open
    with opener(log, 'rt') as f:
        for line in f:
            if 'kafka status event published' not in line:
                continue
            fields = dict(v.split('=', 1) for v in shlex.split(line) if '=' in v)
            run = measured.get(fields['key'].split(':')[0])
            if run:
                publication.append({'phase': run['phase'], 'key': fields['key'],
                                    'seconds': ts(fields['time']) - ts(fields['updated_at'])})
    return {
        'create_by_phase': {
            phase: {'attempted': len(rs),
                    'accepted': sum(200 <= r['status'] < 300 and not r.get('error') for r in rs),
                    'status_counts': dict(collections.Counter(r['status'] for r in rs)),
                    'all_latency_ms': stats(r['latency_ms'] for r in rs)}
            for phase, rs in creates.items()
        },
        'publication_wall_s': stats(r['seconds'] for r in publication),
        'publication_by_phase_s': {
            phase: stats(r['seconds'] for r in publication if r['phase'] == phase)
            for phase in sorted({r['phase'] for r in publication})
        },
        'publication_method': 'Same-scheduler log timestamp minus event.updated_at. Includes serialization, batching, broker acknowledgement and logging; measured run IDs only.',
        'download_checks_by_phase': dict(collections.Counter(r['phase'] for r in rows(raw, 'download_checks'))),
    }


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('root', type=pathlib.Path)
    parser.add_argument('--out', type=pathlib.Path, required=True)
    args = parser.parse_args()
    args.out.write_text(json.dumps(derive(args.root), ensure_ascii=False, indent=2) + '\n')
