export type GraphNodeType =
  | 'ROOM'
  | 'LAB'
  | 'FACULTY_CABIN'
  | 'STAIRS'
  | 'LIFT'
  | 'ENTRANCE'
  | 'CORRIDOR';

export type GraphEdgeType = 'CORRIDOR' | 'STAIRS' | 'LIFT';

export interface GraphNode {
  id: string;
  floorId: string;
  floorNumber: number;
  floorLabel: string;
  code: string;
  label: string;
  type: GraphNodeType;
  x: number;
  y: number;
}

export interface GraphEdge {
  fromNodeId: string;
  toNodeId: string;
  distanceMeters: number;
  isAccessible: boolean;
  edgeType: GraphEdgeType;
}

export interface RouteStep {
  fromNode: GraphNode;
  toNode: GraphNode;
  edgeType: GraphEdgeType;
  distanceMeters: number;
  instruction: string;
}

export interface IndoorRouteResult {
  found: boolean;
  accessibleOnly: boolean;
  totalDistanceMeters: number;
  estimatedWalkSeconds: number;
  nodes: GraphNode[];
  steps: RouteStep[];
}

const FLOOR_HEIGHT_METERS = 4.0;
const WALK_SPEED_MPS = 1.25;

function heuristic(a: GraphNode, b: GraphNode): number {
  const dx = (a.x - b.x) * 0.05;
  const dy = (a.y - b.y) * 0.05;
  const dz = Math.abs(a.floorNumber - b.floorNumber) * FLOOR_HEIGHT_METERS;
  return Math.hypot(dx, dy, dz);
}

function buildInstruction(from: GraphNode, to: GraphNode, edgeType: GraphEdgeType): string {
  if (edgeType === 'LIFT') {
    const dir = to.floorNumber > from.floorNumber ? 'up' : 'down';
    return `Take the lift ${dir} from ${from.floorLabel} to ${to.floorLabel} (${to.label}).`;
  }
  if (edgeType === 'STAIRS') {
    const dir = to.floorNumber > from.floorNumber ? 'up' : 'down';
    return `Take the stairs ${dir} from ${from.floorLabel} to ${to.floorLabel} (${to.label}).`;
  }
  return `Walk along the corridor from ${from.label} (${from.code}) to ${to.label} (${to.code}).`;
}

/**
 * Computes the shortest indoor path between two nodes across floors using A*.
 * When `accessibleOnly` is true, non-accessible edges (such as STAIRS) are skipped.
 */
export function findIndoorPath(
  nodes: readonly GraphNode[],
  edges: readonly GraphEdge[],
  startNodeId: string,
  goalNodeId: string,
  accessibleOnly = false
): IndoorRouteResult {
  const nodeMap = new Map<string, GraphNode>();
  for (const n of nodes) {
    nodeMap.set(n.id, n);
  }

  const start = nodeMap.get(startNodeId);
  const goal = nodeMap.get(goalNodeId);

  if (!start || !goal) {
    return {
      found: false,
      accessibleOnly,
      totalDistanceMeters: 0,
      estimatedWalkSeconds: 0,
      nodes: [],
      steps: [],
    };
  }

  if (start.id === goal.id) {
    return {
      found: true,
      accessibleOnly,
      totalDistanceMeters: 0,
      estimatedWalkSeconds: 0,
      nodes: [start],
      steps: [],
    };
  }

  const adjacency = new Map<string, GraphEdge[]>();
  for (const e of edges) {
    if (accessibleOnly && (!e.isAccessible || e.edgeType === 'STAIRS')) {
      continue;
    }
    const list = adjacency.get(e.fromNodeId) ?? [];
    list.push(e);
    adjacency.set(e.fromNodeId, list);
  }

  const openSet = new Set<string>([start.id]);
  const cameFrom = new Map<string, { prevId: string; edge: GraphEdge }>();
  const gScore = new Map<string, number>([[start.id, 0]]);
  const fScore = new Map<string, number>([[start.id, heuristic(start, goal)]]);

  while (openSet.size > 0) {
    let currentId: string | null = null;
    let lowestF = Infinity;
    for (const id of openSet) {
      const f = fScore.get(id) ?? Infinity;
      if (f < lowestF) {
        lowestF = f;
        currentId = id;
      }
    }

    if (!currentId) break;

    if (currentId === goal.id) {
      const pathNodes: GraphNode[] = [];
      const steps: RouteStep[] = [];
      let cursor: string | undefined = goal.id;

      while (cursor) {
        const node = nodeMap.get(cursor);
        if (node) pathNodes.unshift(node);
        const parent = cameFrom.get(cursor);
        if (!parent) break;
        const fromNode = nodeMap.get(parent.prevId)!;
        const toNode = nodeMap.get(cursor)!;
        steps.unshift({
          fromNode,
          toNode,
          edgeType: parent.edge.edgeType,
          distanceMeters: parent.edge.distanceMeters,
          instruction: buildInstruction(fromNode, toNode, parent.edge.edgeType),
        });
        cursor = parent.prevId;
      }

      const totalDistanceMeters = Number((gScore.get(goal.id) ?? 0).toFixed(2));
      return {
        found: true,
        accessibleOnly,
        totalDistanceMeters,
        estimatedWalkSeconds: Math.ceil(totalDistanceMeters / WALK_SPEED_MPS),
        nodes: pathNodes,
        steps,
      };
    }

    openSet.delete(currentId);
    const neighbors = adjacency.get(currentId) ?? [];

    for (const edge of neighbors) {
      const nextNode = nodeMap.get(edge.toNodeId);
      if (!nextNode) continue;

      const tentativeG = (gScore.get(currentId) ?? Infinity) + edge.distanceMeters;
      if (tentativeG < (gScore.get(edge.toNodeId) ?? Infinity)) {
        cameFrom.set(edge.toNodeId, { prevId: currentId, edge });
        gScore.set(edge.toNodeId, tentativeG);
        fScore.set(edge.toNodeId, tentativeG + heuristic(nextNode, goal));
        openSet.add(edge.toNodeId);
      }
    }
  }

  return {
    found: false,
    accessibleOnly,
    totalDistanceMeters: 0,
    estimatedWalkSeconds: 0,
    nodes: [],
    steps: [],
  };
}
