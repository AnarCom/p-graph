import "./python.tsp";

namespace apiserver {
  union NodeTypeStatus {
    "active",
    "deprecated",
    "disabled",
  }

  model InputPortDefinition {
    name: string;
    title: string;
    dataType: string;
    minConnections?: int32;
    maxConnections?: int32 | null;
  }

  model OutputPortDefinition {
    name: string;
    title: string;
    dataType: string;
    sourcePort?: string;
  }

  union ConfigValueType {
    "string",
    "number",
    "integer",
    "boolean",
    "array",
    "object",
  }

  model ConfigItemsSchema {
    type: ConfigValueType;
  }

  model ConfigPropertySchema {
    type: ConfigValueType;
    title?: string;
    description?: string;
    default?: string | string[] | numeric | boolean;
    "enum"?: (string | numeric | boolean)[];
    items?: ConfigItemsSchema;
  }

  model ConfigSchema {
    "$schema"?: string;
    type: "object";
    properties: Record<ConfigPropertySchema>;
    required?: string[];
    additionalProperties?: boolean;
  }

  model NodeTypeDefinition {
    type: string;
    version: int32;
    title: string;
    description?: string;
    category: string;
    status: NodeTypeStatus;
    inputs: InputPortDefinition[];
    outputs: OutputPortDefinition[];
    configSchema: ConfigSchema;
    editablePorts?: boolean;
    implementation?: PythonImplementation;
  }

  model NodeCatalog {
    catalogVersion: string;
    nodeTypes: NodeTypeDefinition[];
  }
}
