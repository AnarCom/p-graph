type NodeTypeStatus = 'active' | 'deprecated' | 'disabled';

interface PipelineInput {
  type: string;
  title: string;
  required: boolean;
}

export interface Position {
  x: number;
  y: number;
}

export interface Viewport extends Position {
  zoom: number;
}

interface NodeUi extends Record<string, unknown> {
  position?: Position;
  connectionPorts?: { inputs?: string[]; outputs?: string[] };
}

interface GraphUi extends Record<string, unknown> {
  viewport?: Viewport;
}

export interface PipelineNode {
  id: string;
  type: string;
  typeVersion: number;
  title?: string;
  config: Record<string, unknown>;
  inputs?: PortDefinition[];
  outputs?: PortDefinition[];
  implementation?: PythonImplementation;
  ui?: NodeUi;
}

interface EdgeEndpoint {
  nodeId: string;
  port: string;
}

export interface PipelineEdge {
  id: string;
  source: EdgeEndpoint;
  target: EdgeEndpoint;
}

export interface PipelineDefinition {
  schemaVersion: string;
  nodeCatalogVersion: string;
  inputs: Record<string, PipelineInput>;
  nodes: PipelineNode[];
  edges: PipelineEdge[];
  ui?: GraphUi;
}

export interface PipelineDraft {
  pipelineId: string;
  baseRevision: number | null;
  definition: PipelineDefinition;
}

export interface PortDefinition {
  name: string;
  title: string;
  dataType: string;
  sourcePort?: string;
  minConnections?: number;
  maxConnections?: number | null;
}

export type ConfigValueType =
  'string' | 'number' | 'integer' | 'boolean' | 'array' | 'object';

export interface ConfigPropertySchema {
  type: ConfigValueType;
  title?: string;
  description?: string;
  default?: string | string[] | number | boolean;
  items?: { type: ConfigValueType };
  enum?: Array<string | number | boolean>;
}

interface ConfigSchema {
  $schema?: string;
  type: 'object';
  properties: Record<string, ConfigPropertySchema>;
  required?: string[];
  additionalProperties?: boolean;
}

export interface NodeTypeDefinition {
  type: string;
  version: number;
  title: string;
  description?: string;
  category: string;
  status: NodeTypeStatus;
  inputs: PortDefinition[];
  outputs: PortDefinition[];
  configSchema: ConfigSchema;
  editablePorts?: boolean;
  implementation?: PythonImplementation;
}

export interface NodeCatalog {
  catalogVersion: string;
  nodeTypes: NodeTypeDefinition[];
  runtime?: boolean;
}

type ValidationLocationKind =
  'graph' | 'node' | 'port' | 'edge' | 'config';

interface ValidationLocation {
  kind: ValidationLocationKind;
  nodeId?: string;
  edgeId?: string;
  port?: string;
  configPath?: string;
}

export interface ValidationIssue {
  code: string;
  message: string;
  location: ValidationLocation;
}

export interface ValidationResult {
  valid: boolean;
  issues: ValidationIssue[];
}

export interface PythonImplementation {
  language: 'python';
  code: string;
  pythonVersion?: string;
  requirements?: string[];
}

export const defaultPythonCode =
  'from node_io import get_input_file, get_output_file, read_value, write_value\n';

export interface NodeLogs {
  runId: string;
  nodeId: string;
  attempt: number;
  status?: 'Succeeded' | 'Failed' | 'Running';
  text?: string;
  entries: {
    timestamp: string;
    stream: 'stdout' | 'stderr';
    message: string;
  }[];
}
