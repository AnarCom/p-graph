export const wildcardInputDataType = 'any';

export function isSupportedPortType(dataType: string) {
  return dataType.trim() !== '' && dataType !== 'number';
}

export function isParameterPort(dataType: string) {
  return ['integer', 'float', 'boolean', 'json'].includes(dataType);
}

export function arePortTypesCompatible(
  sourceDataType: string,
  targetDataType: string,
  runtime = false,
): boolean {
  return (
    isSupportedPortType(sourceDataType) &&
    isSupportedPortType(targetDataType) &&
    (sourceDataType === targetDataType ||
      (targetDataType === wildcardInputDataType && (!runtime || sourceDataType !== 'control')))
  );
}
