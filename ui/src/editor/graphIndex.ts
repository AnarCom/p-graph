import type { PipelineDefinition, PipelineEdge } from '../domain/pipeline';

type Adjacency = Map<string, string[]>;

export function adjacency(edges: PipelineEdge[], reverse = false): Adjacency {
  const links: Adjacency = new Map();
  for (const { source, target } of edges) {
    const from = reverse ? target.nodeId : source.nodeId;
    const to = reverse ? source.nodeId : target.nodeId;
    const neighbors = links.get(from);
    if (neighbors) neighbors.push(to);
    else links.set(from, [to]);
  }
  return links;
}

export function reachable(links: Adjacency, starts: string[]) {
  const seen = new Set(starts);
  for (const id of seen) {
    for (const next of links.get(id) ?? []) seen.add(next);
  }
  return seen;
}

// Remove nodes with no predecessors. Any remaining nodes belong to, or follow, a cycle.
function hasCycle(outgoing: Adjacency, incoming: Adjacency) {
  const remaining = new Map<string, number>();
  for (const [id, sources] of incoming) remaining.set(id, sources.length);
  const queue = [...outgoing.keys()].filter((id) => !remaining.has(id));
  for (const id of queue) {
    for (const next of outgoing.get(id) ?? []) {
      const count = remaining.get(next)! - 1;
      if (count === 0) {
        remaining.delete(next);
        queue.push(next);
      } else remaining.set(next, count);
    }
  }
  return remaining.size > 0;
}

export function indexGraph({ nodes, edges }: PipelineDefinition) {
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const outgoing = adjacency(edges);
  const incoming = adjacency(edges, true);
  const counts = new Map<string, Map<string, number>>();
  for (const { target } of edges) {
    const ports = counts.get(target.nodeId) ?? new Map<string, number>();
    ports.set(target.port, (ports.get(target.port) ?? 0) + 1);
    counts.set(target.nodeId, ports);
  }
  return {
    nodeById,
    outgoing,
    incoming,
    inputCount: (id: string, port: string) => counts.get(id)?.get(port) ?? 0,
    hasCycle: () => hasCycle(outgoing, incoming),
  };
}
