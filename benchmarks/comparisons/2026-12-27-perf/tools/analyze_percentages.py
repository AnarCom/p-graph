"""Descriptive A/B statistics; no independence or production-SLO assumptions.

Run with Python 3.9+: python3 tools/analyze_percentages.py
Inputs are the preserved per-run CSV and summaries. No third-party libraries.
"""
import csv
import json
import pathlib
import statistics

ROOT = pathlib.Path(__file__).resolve().parents[1]
SCENARIOS = {
    'short/short': 'Короткий',
    'long_matched/long': 'Длинный',
    'mixed_matched/short': 'Короткий в смеси',
    'mixed_matched/long': 'Длинный в смеси',
    'chain4/chain4': 'Цепочка 4',
    'wide4/wide4': 'Параллельные 4',
    'cpu_trace/cpu': 'CPU + tracer',
}


def load(arm, filename):
    return json.loads((ROOT / arm / 'results' / filename).read_text())


def quantile(values, p):
    a = sorted(values)
    i = (len(a) - 1) * p
    lo = int(i)
    return a[lo] + (a[min(lo + 1, len(a) - 1)] - a[lo]) * (i - lo)


def describe(values):
    mean = statistics.mean(values)
    sd = statistics.stdev(values) if len(values) > 1 else None
    return dict(n=len(values), mean=mean, median=statistics.median(values),
                p25=quantile(values, .25), p75=quantile(values, .75),
                p95=quantile(values, .95), min=min(values), max=max(values),
                sample_sd=sd, coefficient_of_variation_pct=100 * sd / mean if sd else None)


def delta(old, new):
    return dict(original=old, improved=new, delta=new - old,
                change_pct=100 * (new / old - 1) if old else None,
                speedup=old / new if new else None)


def proportion(old_success, old_n, new_success, new_n):
    a, b = old_success / old_n, new_success / new_n
    return dict(original_count=old_success, original_n=old_n,
                improved_count=new_success, improved_n=new_n,
                original_pct=100 * a, improved_pct=100 * b,
                difference_percentage_points=100 * (b - a),
                relative_change_pct=100 * (b / a - 1) if a else None)


def main():
    summaries = [load(a, 'summary.json') for a in ('original', 'improved')]
    derived = [load(a, 'derived.json') for a in ('original', 'improved')]
    runs = []
    for arm in ('original', 'improved'):
        with (ROOT / arm / 'results/runs.csv').open(newline='') as f:
            runs.append(list(csv.DictReader(f)))
    comparisons = []
    for key, title in SCENARIOS.items():
        samples = [[float(r['run_terminal_s']) for r in rs
                    if r['phase'] + '/' + r['workload'] == key] for rs in runs]
        desc = [describe(s) for s in samples]
        assert desc[0]['n'] == desc[1]['n']
        for i in range(2):
            assert abs(desc[i]['median'] - summaries[i]['runs'][key]['run_terminal_s']['p50']) < 1e-8
        comparisons.append(dict(scenario=key, title=title, original=desc[0], improved=desc[1],
                                changes={m: delta(desc[0][m], desc[1][m])
                                         for m in ['mean', 'median', 'p95', 'sample_sd']}))
    # Same observed workload mix, with the original 12 short + 6 long requests.
    mix = [describe([float(r['run_terminal_s']) for r in rs
                     if r['phase'] == 'mixed_matched']) for rs in runs]
    all_matched = [describe([float(r['run_terminal_s']) for r in rs
                             if r['phase'] + '/' + r['workload'] in SCENARIOS]) for rs in runs]
    totals = [(sum(p['accepted'] for p in d['create_by_phase'].values()),
               sum(p['attempted'] for p in d['create_by_phase'].values())) for d in derived]
    burst = [d['create_by_phase']['burst'] for d in derived]
    chain = [s['runs']['chain4/chain4'] for s in summaries]
    downloads = [s['http']['download_67108864_concurrency_4'] for s in summaries]
    correctness = {
        'accepted_all': proportion(*totals[0], *totals[1]),
        'accepted_burst': proportion(burst[0]['accepted'], burst[0]['attempted'], burst[1]['accepted'], burst[1]['attempted']),
        'rejected_burst': proportion(burst[0]['attempted'] - burst[0]['accepted'], burst[0]['attempted'],
                                    burst[1]['attempted'] - burst[1]['accepted'], burst[1]['attempted']),
        'complete_chain_statuses': proportion(chain[0]['accepted'] - chain[0]['ui_incomplete'], chain[0]['accepted'],
                                             chain[1]['accepted'] - chain[1]['ui_incomplete'], chain[1]['accepted']),
        'successful_concurrent_downloads': proportion(downloads[0]['requests'] - downloads[0]['errors'], downloads[0]['requests'],
                                                     downloads[1]['requests'] - downloads[1]['errors'], downloads[1]['requests']),
    }
    extra = {}
    for phase, metric in [('download_67108864_concurrency_1', 'successful_latency_ms'),
                          ('download_67108864_concurrency_1', 'ttfb_ms'),
                          ('api_read_100rps', 'successful_latency_ms'),
                          ('api_read_1000rps', 'successful_latency_ms')]:
        a, b = [s['http'][phase][metric] for s in summaries]
        extra[phase + '/' + metric] = dict(n_original=a['n'], n_improved=b['n'],
                                            p50=delta(a['p50'], b['p50']), p95=delta(a['p95'], b['p95']))
    a, b = [d['publication_wall_s'] for d in derived]
    extra['kafka_publication_seconds'] = dict(n_original=a['n'], n_improved=b['n'],
                                            p50=delta(a['p50'], b['p50']), p95=delta(a['p95'], b['p95']))
    result = dict(
        method='Descriptive statistics from one sequential A/B, linear quantiles (n-1)*p; sample SD with n-1 denominator. Runs share batches and infrastructure; they are not independent experimental replications. No inferential p-values or confidence intervals.',
        scenarios=comparisons, correctness=correctness, extra=extra,
        mixed_workload=dict(original=mix[0], improved=mix[1], mean_change=delta(mix[0]['mean'], mix[1]['mean'])),
        matched_workload=dict(original=all_matched[0], improved=all_matched[1],
                              mean_change=delta(all_matched[0]['mean'], all_matched[1]['mean']),
                              note='46 runs per arm, fixed empirical mix of the seven scenarios; excludes burst, cancellations, intentional failures and artifact preparation. Not a production workload estimate.'),
        non_comparable_burst_latency=dict(
            p50=delta(*[s['runs']['burst/short']['run_terminal_s']['p50'] for s in summaries]),
            note='8 versus 20 accepted runs: different executed load, so this is not an equal-load speed comparison.'),
    )
    out = ROOT / 'statistics'
    out.mkdir(exist_ok=True)
    (out / 'statistics.json').write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n')
    fields = ['scenario', 'n_per_arm', 'original_p50_s', 'improved_p50_s', 'p50_saved_s',
              'p50_change_pct', 'p50_speedup', 'original_p95_s', 'improved_p95_s', 'p95_change_pct',
              'original_mean_s', 'improved_mean_s', 'mean_change_pct']
    with (out / 'latency.csv').open('w', newline='') as f:
        writer = csv.DictWriter(f, fieldnames=fields)
        writer.writeheader()
        for row in comparisons:
            a, b, d = row['original'], row['improved'], row['changes']
            writer.writerow(dict(scenario=row['scenario'], n_per_arm=a['n'],
                                 original_p50_s=a['median'], improved_p50_s=b['median'],
                                 p50_saved_s=-d['median']['delta'], p50_change_pct=d['median']['change_pct'],
                                 p50_speedup=d['median']['speedup'], original_p95_s=a['p95'], improved_p95_s=b['p95'],
                                 p95_change_pct=d['p95']['change_pct'], original_mean_s=a['mean'],
                                 improved_mean_s=b['mean'], mean_change_pct=d['mean']['change_pct']))
    print(json.dumps({'scenarios': len(comparisons), 'mixed_mean': result['mixed_workload']['mean_change'],
                      'matched_mean': result['matched_workload']['mean_change']}, ensure_ascii=False))


if __name__ == '__main__':
    main()
