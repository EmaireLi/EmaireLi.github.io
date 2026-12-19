export function inside(point, [west, south, east, north]) {
  return Array.isArray(point) && point.length === 2 && point.every(Number.isFinite)
    && point[0] >= west && point[0] <= east && point[1] >= south && point[1] <= north;
}

// GCJ-02 forward displacement, inverted below for the Chengdu basemap.
function offset(lon, lat) {
  const x = lon - 105, y = lat - 35;
  const wave = (v, a, b) => (a * Math.sin(v * Math.PI) + b * Math.sin(v * Math.PI / 3)) * 2 / 3;
  const common = wave(6 * x, 20, 20);
  const dy = -100 + 2*x + 3*y + 0.2*y*y + 0.1*x*y + 0.2*Math.sqrt(Math.abs(x))
    + common + wave(y, 20, 40) + wave(y/12, 160, 320);
  const dx = 300 + x + 2*y + 0.1*x*x + 0.1*x*y + 0.1*Math.sqrt(Math.abs(x))
    + common + wave(x, 20, 40) + wave(x/12, 150, 300);
  const rad = lat * Math.PI / 180;
  const e2 = 0.006693421622965943;
  const m = 1 - e2 * Math.sin(rad) ** 2;
  const scale = 180 * Math.sqrt(m) / (6378245 * Math.PI);
  return [dx * scale / Math.cos(rad), dy * scale * m / (1 - e2)];
}

export function fromAmap(lon, lat) {
  let point = [lon, lat];
  for (let i = 0; i < 6; i++) {
    const [dx, dy] = offset(...point);
    point = [lon - dx, lat - dy];
  }
  return point.map(n => +n.toFixed(6));
}
