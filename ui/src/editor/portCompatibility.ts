export const portDataTypes = ['artifact.file', 'text'];

export function arePortTypesCompatible(
  sourceDataType: string,
  targetDataType: string,
): boolean {
  return portDataTypes.includes(sourceDataType) && sourceDataType === targetDataType;
}
