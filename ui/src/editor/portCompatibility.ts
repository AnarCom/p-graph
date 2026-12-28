export const portDataTypes = [
  'artifact.file', 'text', 'integer', 'float', 'boolean', 'json', 'multipart',
];

export function arePortTypesCompatible(
  sourceDataType: string,
  targetDataType: string,
): boolean {
  return portDataTypes.includes(sourceDataType) && sourceDataType === targetDataType;
}
