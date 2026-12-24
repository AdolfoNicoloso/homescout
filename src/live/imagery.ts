const R = 6378137
const clampPx = (n: number, max: number) => Math.max(16, Math.min(max, Math.round(n)))

/** Esri World Imagery, `meters` of ground across the width. Attribution required near the image: "Esri, Maxar, Earthstar Geographics". */
export function aerialUrl(lat: number, lng: number, meters = 200, w = 800, h = 500): string {
  const W = clampPx(w, 2048), H = clampPx(h, 2048), rad = Math.PI / 180
  const x = R * lng * rad, y = R * Math.log(Math.tan(Math.PI / 4 + (lat * rad) / 2))
  const halfW = meters / 2 / Math.cos(lat * rad), halfH = (halfW * H) / W // Web Mercator stretches by 1/cos(lat)
  const bbox = [x - halfW, y - halfH, x + halfW, y + halfH].map(n => n.toFixed(2)).join(',')
  return `https://services.arcgisonline.com/arcgis/rest/services/World_Imagery/MapServer/export?bbox=${bbox}&bboxSR=3857&imageSR=3857&size=${W},${H}&format=jpg&f=image`
}

/** Google Street View Static image; null without a key. Missing coverage returns 404, so <img onError> fires. */
export function streetViewUrl(lat: number, lng: number, key: string, w = 640, h = 400): string | null {
  if (!key.trim()) return null
  const q = new URLSearchParams({ size: `${clampPx(w, 640)}x${clampPx(h, 640)}`, location: `${lat},${lng}`, source: 'outdoor', return_error_code: 'true', key: key.trim() })
  return `https://maps.googleapis.com/maps/api/streetview?${q}`
}

/** Free, no key: opens Google Maps Street View in a new tab. */
export const streetViewLink = (lat: number, lng: number): string =>
  `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat},${lng}`
