import type {
  PipelineDefinition,
  PipelineEdge,
  PipelineNode,
} from '../domain/pipeline';

function serializeNode(node: PipelineNode): PipelineNode {
  return {
    id: node.id,
    type: node.type,
    typeVersion: node.typeVersion,
    ...(node.title === undefined ? {} : { title: node.title }),
    config: structuredClone(node.config),
    ...(node.inputs === undefined
      ? {}
      : { inputs: structuredClone(node.inputs) }),
    ...(node.outputs === undefined
      ? {}
      : { outputs: structuredClone(node.outputs) }),
    ...(node.implementation === undefined
      ? {}
      : { implementation: structuredClone(node.implementation) }),
    ...(node.ui === undefined ? {} : { ui: structuredClone(node.ui) }),
  };
}

function serializeEdge(edge: PipelineEdge): PipelineEdge {
  return {
    id: edge.id,
    source: {
      nodeId: edge.source.nodeId,
      port: edge.source.port,
    },
    target: {
      nodeId: edge.target.nodeId,
      port: edge.target.port,
    },
  };
}

export function serializeDefinition(
  definition: PipelineDefinition,
): PipelineDefinition {
  return {
    schemaVersion: definition.schemaVersion,
    nodeCatalogVersion: definition.nodeCatalogVersion,
    inputs: structuredClone(definition.inputs),
    nodes: definition.nodes.map(serializeNode),
    edges: definition.edges.map(serializeEdge),
    ...(definition.ui === undefined
      ? {}
      : { ui: structuredClone(definition.ui) }),
  };
}

export function toBackendJson(definition: PipelineDefinition): string {
  return JSON.stringify(serializeDefinition(definition), null, 2);
}
