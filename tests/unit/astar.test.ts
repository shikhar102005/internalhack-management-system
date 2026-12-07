import { describe, expect, it } from 'vitest';
import { findIndoorPath, type GraphEdge, type GraphNode } from '../../src/modules/navigation/astar.js';

const nodes: GraphNode[] = [
  { id: 'ent', floorId: 'f0', floorNumber: 0, floorLabel: 'Ground', code: 'PRP-ENT', label: 'Main Entrance', type: 'ENTRANCE', x: 0, y: 0 },
  { id: 'st0', floorId: 'f0', floorNumber: 0, floorLabel: 'Ground', code: 'ST-0', label: 'Stairs G', type: 'STAIRS', x: 10, y: 0 },
  { id: 'lf0', floorId: 'f0', floorNumber: 0, floorLabel: 'Ground', code: 'LF-0', label: 'Lift G', type: 'LIFT', x: 30, y: 0 },
  { id: 'st2', floorId: 'f2', floorNumber: 2, floorLabel: '2nd Floor', code: 'ST-2', label: 'Stairs 2', type: 'STAIRS', x: 10, y: 0 },
  { id: 'lf2', floorId: 'f2', floorNumber: 2, floorLabel: '2nd Floor', code: 'LF-2', label: 'Lift 2', type: 'LIFT', x: 30, y: 0 },
  { id: 'rm214', floorId: 'f2', floorNumber: 2, floorLabel: '2nd Floor', code: 'PRP-214', label: 'Room 214', type: 'ROOM', x: 20, y: 10 },
  { id: 'isolated', floorId: 'f2', floorNumber: 2, floorLabel: '2nd Floor', code: 'PRP-999', label: 'Locked Vault', type: 'ROOM', x: 100, y: 100 },
];

const edges: GraphEdge[] = [
  { fromNodeId: 'ent', toNodeId: 'st0', distanceMeters: 10, isAccessible: true, edgeType: 'CORRIDOR' },
  { fromNodeId: 'ent', toNodeId: 'lf0', distanceMeters: 25, isAccessible: true, edgeType: 'CORRIDOR' },
  { fromNodeId: 'st0', toNodeId: 'st2', distanceMeters: 12, isAccessible: false, edgeType: 'STAIRS' },
  { fromNodeId: 'lf0', toNodeId: 'lf2', distanceMeters: 10, isAccessible: true, edgeType: 'LIFT' },
  { fromNodeId: 'st2', toNodeId: 'rm214', distanceMeters: 14, isAccessible: true, edgeType: 'CORRIDOR' },
  { fromNodeId: 'lf2', toNodeId: 'rm214', distanceMeters: 18, isAccessible: true, edgeType: 'CORRIDOR' },
];

describe('Indoor Navigation A* Router', () => {
  it('takes the shorter stairs route by default', () => {
    const result = findIndoorPath(nodes, edges, 'ent', 'rm214', false);
    expect(result.found).toBe(true);
    expect(result.totalDistanceMeters).toBe(36);
    expect(result.nodes.map((n) => n.id)).toEqual(['ent', 'st0', 'st2', 'rm214']);
    expect(result.steps.some((s) => s.edgeType === 'STAIRS')).toBe(true);
  });

  it('avoids stairs and routes via lift when accessibleOnly is true', () => {
    const result = findIndoorPath(nodes, edges, 'ent', 'rm214', true);
    expect(result.found).toBe(true);
    expect(result.totalDistanceMeters).toBe(53);
    expect(result.nodes.map((n) => n.id)).toEqual(['ent', 'lf0', 'lf2', 'rm214']);
    expect(result.steps.every((s) => s.edgeType !== 'STAIRS')).toBe(true);
    expect(result.steps.some((s) => s.edgeType === 'LIFT')).toBe(true);
  });

  it('returns found=false when destination is disconnected or missing', () => {
    expect(findIndoorPath(nodes, edges, 'ent', 'isolated').found).toBe(false);
    expect(findIndoorPath(nodes, edges, 'ent', 'missing-id').found).toBe(false);
  });

  it('handles zero-step routing when start equals goal', () => {
    const result = findIndoorPath(nodes, edges, 'ent', 'ent');
    expect(result.found).toBe(true);
    expect(result.totalDistanceMeters).toBe(0);
    expect(result.steps).toHaveLength(0);
  });
});
