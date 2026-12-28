import { describe, expect, it } from 'vitest';
import { pythonResourcesIssues } from './pythonResources';

describe('pythonResourcesIssues', () => {
  it('accepts a fully specified valid request', () => {
    expect(
      pythonResourcesIssues({
        bound: 'gpu',
        cpu: 0.5,
        ram: '256Mi',
        vram: '8Gi',
        diskSpace: '1Gi',
      }),
    ).toEqual([]);
  });

  it('ignores absent fields', () => {
    expect(pythonResourcesIssues({})).toEqual([]);
  });

  it('rejects an unknown bound', () => {
    const issues = pythonResourcesIssues({ bound: 'tpu' });
    expect(issues).toHaveLength(1);
    expect(issues[0]?.field).toBe('bound');
  });

  it('rejects non-positive or too precise cpu values', () => {
    expect(pythonResourcesIssues({ cpu: 0 })).toHaveLength(1);
    expect(pythonResourcesIssues({ cpu: -1 })).toHaveLength(1);
    expect(pythonResourcesIssues({ cpu: 0.1234 })).toHaveLength(1);
    expect(pythonResourcesIssues({ cpu: 0.125 })).toEqual([]);
    expect(pythonResourcesIssues({ cpu: '2' })).toHaveLength(1);
  });

  it('validates k8s quantities per field', () => {
    expect(pythonResourcesIssues({ ram: '256Mi' })).toEqual([]);
    expect(pythonResourcesIssues({ ram: '1Gi' })).toEqual([]);
    expect(pythonResourcesIssues({ ram: '256' })).toEqual([]);
    expect(pythonResourcesIssues({ ram: '-256Mi' })).toHaveLength(1);
    expect(pythonResourcesIssues({ ram: '256XB' })).toHaveLength(1);
    expect(pythonResourcesIssues({ ram: '0' })).toHaveLength(1);
    expect(pythonResourcesIssues({ ram: 256 })).toHaveLength(1);
    expect(pythonResourcesIssues({ vram: '0' })).toEqual([]);
    expect(pythonResourcesIssues({ vram: '0Gi' })).toEqual([]);
    expect(pythonResourcesIssues({ diskSpace: '0Gi' })).toHaveLength(1);
  });
});
