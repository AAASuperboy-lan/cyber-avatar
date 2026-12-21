// 🗺 2026-12-21 家里的平面图（遥控光标页 /api/dad/cursor 共用）
// 坐标和 src/home3d_page.js 的 ROOMS / GARDEN 保持一致（改房子尺寸时两边都要动）
export const HOUSE_MAP = {
  rooms: [
    { name: '主卧', x: 0, z: 0, w: 4.0, d: 3.6 },
    { name: '书房', x: 4.0, z: 0, w: 3.2, d: 3.6 },
    { name: '客厅', x: 7.2, z: 0, w: 5.0, d: 3.6 },
    { name: '走廊', x: 0.8, z: 3.6, w: 7.6, d: 1.4 },
    { name: '小卧', x: 0, z: 5.0, w: 3.6, d: 3.2 },
    { name: '浴室', x: 3.6, z: 5.0, w: 2.2, d: 4.2 },
    { name: '厨房', x: 5.8, z: 5.0, w: 2.6, d: 4.6 },
    { name: '阳台', x: 8.4, z: 3.6, w: 3.8, d: 5.6 },
  ],
  porch: { name: '门口', x: -1.4, z: 4.0, w: 2.2, d: 1.5 },
  garden: { x: -12, z: -9, w: 34, d: 28 },
  // 手机页上的快捷落点
  spots: [
    { name: '门口', x: -0.4, z: 4.6 },
    { name: '客厅', x: 9.6, z: 2.9 },
    { name: '院子', x: -3.0, z: 8.0 },
    { name: '长椅旁', x: -6.6, z: 7.1 },
    { name: '花园', x: 2.0, z: 12.0 },
  ],
};

function inside(r, x, z) {
  return x >= r.x && x <= r.x + r.w && z >= r.z && z <= r.z + r.d;
}

export function inMap(x, z) {
  return inside(HOUSE_MAP.garden, x, z);
}

/** 给位置一个名字：房间里用房间名，门口/院子用潮庭（跟 3D 里一致） */
export function placeAt(x, z) {
  for (const r of HOUSE_MAP.rooms) if (inside(r, x, z)) return r.name;
  if (inside(HOUSE_MAP.garden, x, z)) return '潮庭';
  return '';
}

/** 没记过坐标时，用房间中间当回退点 */
export function spotOf(place) {
  for (const r of HOUSE_MAP.rooms) if (r.name === place) return [r.x + r.w / 2, r.z + r.d / 2];
  if (place === '门口') return [-0.4, 4.6];
  if (place === '潮庭') return [10.1, 12.3];
  return [9.6, 2.9];
}
