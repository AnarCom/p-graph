export const pythonResourceFields = [
  'bound',
  'cpu',
  'ram',
  'vram',
  'diskSpace',
] as const;

export type PythonResourceField = (typeof pythonResourceFields)[number];

export interface PythonResourceIssue {
  code: string;
  field: PythonResourceField;
  message: string;
}

const quantityPattern = new RegExp(
  '^[0-9]+(?:\\.[0-9]+)?(?:n|u|m|k|M|G|T|P|E|Ki|Mi|Gi|Ti|Pi|Ei)?$',
);

const fieldTitles: Record<PythonResourceField, string> = {
  bound: 'Тип нагрузки',
  cpu: 'CPU (vCPU)',
  ram: 'RAM',
  vram: 'VRAM',
  diskSpace: 'Временный диск',
};

function quantityValue(text: string): number | null {
  if (!quantityPattern.test(text)) return null;
  const value = Number(text.replace(/[A-Za-z]+$/, ''));
  return Number.isFinite(value) ? value : null;
}

function validCpu(value: number): boolean {
  if (!Number.isFinite(value) || value <= 0) return false;
  return Number.isInteger(Number((value * 1000).toPrecision(15)));
}

export function pythonResourcesIssues(
  config: Record<string, unknown>,
): PythonResourceIssue[] {
  const issues: PythonResourceIssue[] = [];
  const title = (field: PythonResourceField) => fieldTitles[field];

  const bound = config.bound;
  if (bound !== undefined && (typeof bound !== 'string' || !['cpu', 'gpu'].includes(bound))) {
    issues.push({
      code: 'INVALID_RESOURCE_BOUND',
      field: 'bound',
      message: 'Тип нагрузки должен быть cpu или gpu',
    });
  }

  const cpu = config.cpu;
  if (cpu !== undefined) {
    if (typeof cpu !== 'number' || Number.isNaN(cpu)) {
      issues.push({
        code: 'INVALID_RESOURCE_CPU',
        field: 'cpu',
        message: `${title('cpu')}: укажите число`,
      });
    } else if (!validCpu(cpu)) {
      issues.push({
        code: 'INVALID_RESOURCE_CPU',
        field: 'cpu',
        message: `${title('cpu')}: положительное число с не более чем тремя знаками после запятой`,
      });
    }
  }

  const quantities: { field: PythonResourceField; allowZero: boolean }[] = [
    { field: 'ram', allowZero: false },
    { field: 'vram', allowZero: true },
    { field: 'diskSpace', allowZero: false },
  ];
  for (const { field, allowZero } of quantities) {
    const value = config[field];
    if (value === undefined) continue;
    const text = typeof value === 'string' ? value : '';
    const parsed = quantityValue(text);
    if (parsed === null) {
      issues.push({
        code: `INVALID_RESOURCE_${field.toUpperCase()}`,
        field,
        message: `${title(field)}: укажите размер с суффиксом, например 256Mi или 1Gi`,
      });
    } else if (!allowZero && parsed === 0) {
      issues.push({
        code: `INVALID_RESOURCE_${field.toUpperCase()}`,
        field,
        message: `${title(field)}: должен быть больше нуля`,
      });
    }
  }

  return issues;
}

export function pythonResourceFieldTitle(field: PythonResourceField): string {
  return fieldTitles[field];
}
