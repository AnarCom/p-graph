export const valueInputType = 'builtin.value-input';

export const valueInputTypes = {
  text: 'Текст',
  integer: 'Целое число',
  float: 'Дробное число',
  boolean: 'Логическое значение',
  json: 'JSON',
} as const;

export function valueInputDataType(config: Record<string, unknown>) {
  return typeof config.dataType === 'string' ? config.dataType : 'text';
}

export function valueInputError(config: Record<string, unknown>) {
  const value = typeof config.value === 'string' ? config.value.trim() : '';
  switch (valueInputDataType(config)) {
    case 'text':
      return;
    case 'integer':
      return /^[+-]?[0-9]+$/.test(value) ? undefined : 'Введите целое число';
    case 'float':
      return /^[+-]?(?:[0-9]+(?:[.,][0-9]*)?|[.,][0-9]+)(?:[eE][+-]?[0-9]+)?$/.test(value) &&
        Number.isFinite(Number(value.replace(',', '.')))
        ? undefined
        : 'Введите конечное число';
    case 'boolean':
      return value === 'true' || value === 'false'
        ? undefined
        : 'Выберите логическое значение';
    case 'json':
      try {
        JSON.parse(value);
        return;
      } catch {
        return 'Введите корректный JSON';
      }
    default:
      return 'Выберите тип значения';
  }
}
