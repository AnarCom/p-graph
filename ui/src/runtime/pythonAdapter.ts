import type {
  PipelineDefinition,
  PipelineNode,
  PythonImplementation,
} from '../domain/pipeline';

const marker = '# pgraph-function-v1:';
const encode = (text: string) =>
  btoa(
    Array.from(new TextEncoder().encode(text), (b) =>
      String.fromCharCode(b),
    ).join(''),
  );
const decode = (text: string) =>
  new TextDecoder('utf-8', { fatal: true }).decode(
    Uint8Array.from(atob(text), (c) => c.charCodeAt(0)),
  );

export function readPythonContent(content: string): PythonImplementation {
  if (content.startsWith(marker)) {
    try {
      const code = decode(content.slice(marker.length).split('\n')[0]!);
      return { language: 'python', entrypoint: 'run', mode: 'function', code };
    } catch {
      /* An ordinary script with a malformed marker stays a script. */
    }
  }
  return {
    language: 'python',
    entrypoint: 'run',
    mode: 'script',
    code: content,
  };
}

// The backend executes this file; user code is never evaluated in the browser.
export function pythonContent(
  node: PipelineNode,
  definition?: PipelineDefinition,
): string {
  const implementation = node.implementation;
  if (implementation?.mode === 'script') return implementation.code;
  const source = encode(implementation?.code ?? '');
  const inputs = (node.inputs ?? []).map((port) => {
    if (port.dataType !== 'any' || !definition) return port;
    const edge = definition.edges.find(
      (edge) =>
        edge.target.nodeId === node.id && edge.target.port === port.name,
    );
    const source = definition.nodes.find(
      (node) => node.id === edge?.source.nodeId,
    );
    const dataType =
      source?.outputs?.find((port) => port.name === edge?.source.port)
        ?.dataType ??
      (source?.type === 'builtin.file-input' ? 'artifact.file' : 'text');
    return { ...port, dataType };
  });
  const ports = encode(JSON.stringify({ inputs, outputs: node.outputs ?? [] }));
  return `${marker}${source}
import base64 as _b64, json as _json, pathlib as _path, shutil as _shutil
_ports = _json.loads(_b64.b64decode('${ports}'))
_namespace = {'__name__': '__pgraph_node__'}
exec(compile(_b64.b64decode('${source}').decode('utf-8'), '<user-code>', 'exec'), _namespace)
_inputs = {}
for _port in _ports['inputs']:
    _name, _type = _port['name'], _port['dataType']
    if _type == 'control':
        _inputs[_name] = None
        continue
    _file = _path.Path('/inputs') / _name
    if _type == 'artifact.file':
        _inputs[_name] = str(_file)
    else:
        _value = _file.read_text(encoding='utf-8')
        if _type in ('number', 'integer', 'boolean', 'json'):
            _value = _json.loads(_value)
        _inputs[_name] = _value
_results = _namespace['run'](_inputs)
if not isinstance(_results, dict):
    raise TypeError('run(inputs) must return a dictionary')
_path.Path('/outputs').mkdir(parents=True, exist_ok=True)
for _port in _ports['outputs']:
    _name, _type = _port['name'], _port['dataType']
    if _name not in _results:
        raise ValueError('Missing output: ' + _name)
    _file, _value = _path.Path('/outputs') / _name, _results[_name]
    if _type == 'artifact.file':
        if _path.Path(_value).resolve() != _file.resolve():
            _shutil.copyfile(_value, _file)
    elif _type in ('number', 'integer', 'boolean', 'json'):
        _file.write_text(_json.dumps(_value, ensure_ascii=False), encoding='utf-8')
    else:
        _file.write_text(str(_value), encoding='utf-8')
`;
}
