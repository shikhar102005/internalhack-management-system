import { getPrisma } from '../../lib/prisma.js';
import { Errors } from '../../lib/errors.js';
import { findIndoorPath, type GraphEdge, type GraphNode } from './astar.js';

/**
 * Computes step-by-step indoor route inside a campus building across floors.
 */
export async function computeIndoorRoute(params: {
  fromNodeId: string;
  toNodeId: string;
  accessibleOnly: boolean;
}) {
  const prisma = getPrisma();

  const [startNode, goalNode] = await Promise.all([
    prisma.navNode.findUnique({
      where: { id: params.fromNodeId },
      include: { floor: { include: { building: true } } },
    }),
    prisma.navNode.findUnique({
      where: { id: params.toNodeId },
      include: { floor: { include: { building: true } } },
    }),
  ]);

  if (!startNode) throw Errors.notFound('Start navigation node');
  if (!goalNode) throw Errors.notFound('Destination navigation node');

  if (startNode.floor.buildingId !== goalNode.floor.buildingId) {
    throw Errors.badRequest(
      'Indoor route nodes belong to different buildings. Use outdoor coordinates for block-to-block handover first.'
    );
  }

  const buildingId = startNode.floor.buildingId;
  const dbNodes = await prisma.navNode.findMany({
    where: { floor: { buildingId } },
    include: { floor: true },
  });

  const nodeIds = dbNodes.map((n) => n.id);
  const dbEdges = await prisma.navEdge.findMany({
    where: {
      fromNodeId: { in: nodeIds },
      toNodeId: { in: nodeIds },
    },
  });

  const graphNodes: GraphNode[] = dbNodes.map((n) => ({
    id: n.id,
    floorId: n.floorId,
    floorNumber: n.floor.floorNumber,
    floorLabel: n.floor.label,
    code: n.code,
    label: n.label,
    type: n.type,
    x: n.x,
    y: n.y,
  }));

  const graphEdges: GraphEdge[] = dbEdges.map((e) => ({
    fromNodeId: e.fromNodeId,
    toNodeId: e.toNodeId,
    distanceMeters: e.distanceMeters,
    isAccessible: e.isAccessible,
    edgeType: e.edgeType,
  }));

  const route = findIndoorPath(
    graphNodes,
    graphEdges,
    params.fromNodeId,
    params.toNodeId,
    params.accessibleOnly
  );

  if (!route.found) {
    throw Errors.notFound('Connected indoor path between selected rooms');
  }

  return {
    building: startNode.floor.building,
    ...route,
  };
}
