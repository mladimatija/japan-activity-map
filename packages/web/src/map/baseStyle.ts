import { dyeValue } from './dye.ts';
import { type MapDye, WHITE } from './palette.ts';
import type {
  ExpressionSpecification,
  FilterSpecification,
  LayerSpecification,
  Map as MapLibre,
  StyleSpecification,
} from 'maplibre-gl';
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { Data } from '../data.ts';

/** The layer and source that cover everything outside Japan and its band of sea. */
export const MASK_ID = 'japan-mask';

/** A map shows by then even if its first frame never completes (tiles failing). */
const REVEAL_MS = 6000;

/**
 * Keeps a map hidden until its first complete frame and then fades it in, so the sea and land
 * tiles never show arriving in patches. Pass `reveal` the map once it has loaded; put `style` on
 * the map and the style's sea colour behind it.
 */
export const useReveal = (): {
  shown: boolean;
  style: CSSProperties;
  reveal: (map: MapLibre) => void;
} => {
  const [shown, setShown] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const reveal = useCallback((map: MapLibre) => {
    map.once('idle', () => setShown(true));
    timer.current = setTimeout(() => setShown(true), REVEAL_MS);
  }, []);
  return { shown, style: { opacity: shown ? 1 : 0, transition: 'opacity 250ms ease-out' }, reveal };
};

/** A base map style, made ready for the map's first frame, and what our layers need from it. */
export interface BaseStyle {
  style: StyleSpecification | string;
  /** Its first label layer: our layers that sit under place names go just before it. */
  labels?: string;
  /** Its first water fill: the hillshade and the prefecture colours go under the sea and lakes. */
  water?: string;
  /** A regular font its glyph server has, for our own labels. */
  font: { 'text-font'?: string[] };
  /** Its vector source with OpenMapTiles boundary lines, for drawing prefecture borders. */
  borders?: string;
  /** Its sea colour, which also covers everything outside Japan: what shows before the map. */
  sea?: string;
}

/** Japan and its band of sea: the holes in the mask, as one shape. */
export const japanArea = (mask: Data['mask']): GeoJSON.MultiPolygon => {
  const rings = mask.features[0]?.geometry.coordinates.slice(1) ?? [];
  return { type: 'MultiPolygon', coordinates: rings.map((ring) => [ring]) };
};

const COLOUR = /^(#|rgb|hsl)/;

/** A colour from a paint value: as is, the last of an expression's colours, or a zoom stop's. */
const colourOf = (value: unknown): string | undefined => {
  if (typeof value === 'string') return COLOUR.test(value) ? value : undefined;
  const parts = Array.isArray(value)
    ? value
    : value && typeof value === 'object' && 'stops' in value && Array.isArray(value.stops)
      ? value.stops.flat()
      : [];
  return parts
    .filter((part): part is string => typeof part === 'string' && COLOUR.test(part))
    .at(-1);
};

const isWater = (layer: LayerSpecification) =>
  layer.type === 'fill' && 'source-layer' in layer && layer['source-layer'] === 'water';

const FILLS = ['background-color', 'fill-color', 'fill-outline-color', 'fill-extrusion-color'];

/**
 * A layer dyed (map/dye.ts): water plainly, the rest with a cast. With a `tone` (a base map too
 * dark to read) lines and place names are dyed too: land and roads lifted, the sea set under the
 * land, names light on a dark halo.
 */
const dyeLayer = (layer: LayerSpecification, dye: MapDye): LayerSpecification => {
  if (!('paint' in layer) || !layer.paint) return layer;
  const { tone } = dye;
  const wet =
    isWater(layer) ||
    ('source-layer' in layer && layer['source-layer'] === 'waterway' && layer.type === 'line');
  const lift = tone ? (lightness: number) => tone.floor + tone.gain * lightness : undefined;
  const how = (key: string): [chroma: number, to?: (lightness: number) => number] | undefined => {
    if (layer.type === 'symbol')
      return !tone
        ? undefined
        : key === 'text-color'
          ? [dye.land / 2, () => tone.text]
          : key === 'text-halo-color'
            ? [dye.land, () => tone.halo]
            : undefined;
    if (wet)
      return key === 'line-color' || FILLS.includes(key)
        ? [dye.water, tone ? () => tone.sea : undefined]
        : undefined;
    if (layer.type === 'line') return tone && key === 'line-color' ? [dye.land, lift] : undefined;
    return FILLS.includes(key) ? [dye.land, lift] : undefined;
  };
  const paint = Object.fromEntries(
    Object.entries(layer.paint).map(([key, value]) => {
      const rule = how(key);
      return [key, rule ? dyeValue(value, dye.hue, rule[0], rule[1]) : value];
    }),
  );
  return { ...layer, paint } as LayerSpecification;
};

/** The regular weight of the fonts the style's labels use (the first is often an italic). */
const fontOf = (layers: LayerSpecification[]): BaseStyle['font'] => {
  const fonts = layers
    .map((layer) => (layer.type === 'symbol' ? layer.layout?.['text-font'] : undefined))
    .filter(
      (value): value is string[] =>
        Array.isArray(value) && value.length > 0 && value.every((part) => typeof part === 'string'),
    );
  const chosen =
    fonts.find((value) => value.some((font) => /regular/i.test(font))) ??
    fonts.find((value) => !value.some((font) => /italic/i.test(font))) ??
    fonts[0];
  return chosen ? { 'text-font': chosen } : {};
};

/**
 * The base style as the map should first draw it, so nothing flashes and then changes: outside
 * Japan covered in the style's own sea colour, under its labels (a coastal name reaching out over
 * the sea is not cut off), and only the labels inside Japan's area kept, so foreign names never show.
 * With a `dye` (the default base maps), its greys are dyed indigo first, the sea included.
 */
export const prepareStyle = (
  given: StyleSpecification,
  mask: Data['mask'],
  dye?: MapDye,
): BaseStyle => {
  const style = dye
    ? { ...given, layers: given.layers.map((layer) => dyeLayer(layer, dye)) }
    : given;
  const water = style.layers.find(isWater);
  const background = style.layers.find((layer) => layer.type === 'background');
  const sea =
    colourOf(water?.type === 'fill' ? water.paint?.['fill-color'] : undefined) ??
    colourOf(
      background?.type === 'background' ? background.paint?.['background-color'] : undefined,
    ) ??
    WHITE;
  const within = ['within', japanArea(mask)] as unknown as ExpressionSpecification;
  // Prefecture borders (admin level 4) are drawn by the map itself, from these same tiles, so it can
  // stand them down where it draws a selected prefecture's own border; the style's copy goes.
  const notPrefecture = [
    '!=',
    ['to-number', ['get', 'admin_level']],
    4,
  ] as unknown as ExpressionSpecification;
  const layers = style.layers.map((layer): LayerSpecification => {
    if (
      layer.type === 'line' &&
      'source-layer' in layer &&
      layer['source-layer'] === 'boundary' &&
      (!layer.filter || JSON.stringify(layer.filter).includes('["get"'))
    )
      return {
        ...layer,
        filter: (layer.filter
          ? ['all', layer.filter, notPrefecture]
          : notPrefecture) as FilterSpecification,
      };
    if (layer.type !== 'symbol' || JSON.stringify(layer.filter ?? null).includes('"within"'))
      return layer;
    const filter = (layer.filter ? ['all', layer.filter, within] : within) as FilterSpecification;
    return { ...layer, filter };
  });
  // The mask goes over everything that is not a label: after the last fill or line, so a style
  // that names its waters early (before its roads) does not leave the roads of other countries
  // above it. -1 when the style has no labels after that.
  const lastDrawn = layers.findLastIndex((layer) => layer.type !== 'symbol');
  const firstLabel = lastDrawn + 1 < layers.length ? lastDrawn + 1 : -1;
  const maskLayer: LayerSpecification = {
    id: MASK_ID,
    type: 'fill',
    source: MASK_ID,
    paint: { 'fill-color': sea, 'fill-antialias': false },
  };
  if (firstLabel < 0) layers.push(maskLayer);
  else layers.splice(firstLabel, 0, maskLayer);
  const boundary = style.layers.find(
    (layer) => 'source-layer' in layer && layer['source-layer'] === 'boundary',
  );
  return {
    style: {
      ...style,
      sources: {
        ...style.sources,
        [MASK_ID]: { type: 'geojson', data: mask as unknown as GeoJSON.FeatureCollection },
      },
      layers,
    },
    labels: layers[firstLabel + 1]?.id,
    water: water?.id,
    font: fontOf(style.layers),
    borders: boundary && 'source' in boundary ? boundary.source : undefined,
    sea,
  };
};

/** Addresses in a style can be relative to the style's own; the map gets the style as an object. */
const absolute = (style: StyleSpecification, base: string): StyleSpecification => {
  const resolve = (address: string) =>
    /^[a-z][a-z\d+.-]*:/i.test(address)
      ? address
      : new URL(address, base).href.replaceAll('%7B', '{').replaceAll('%7D', '}');
  const sources = Object.fromEntries(
    Object.entries(style.sources).map(([id, source]) => [
      id,
      {
        ...source,
        ...('url' in source && typeof source.url === 'string' ? { url: resolve(source.url) } : {}),
        ...('tiles' in source && Array.isArray(source.tiles)
          ? { tiles: source.tiles.map(resolve) }
          : {}),
      },
    ]),
  ) as StyleSpecification['sources'];
  return {
    ...style,
    sources,
    ...(style.glyphs ? { glyphs: resolve(style.glyphs) } : {}),
    ...(typeof style.sprite === 'string'
      ? { sprite: resolve(style.sprite) }
      : Array.isArray(style.sprite)
        ? { sprite: style.sprite.map((entry) => ({ ...entry, url: resolve(entry.url) })) }
        : {}),
  };
};

const styles = new Map<string, Promise<StyleSpecification | undefined>>();

/** A style file, fetched once per address; undefined when it cannot be had. */
const fetchStyle = (url: string): Promise<StyleSpecification | undefined> => {
  let style = styles.get(url);
  if (!style) {
    style = fetch(url)
      .then((response) =>
        response.ok ? (response.json() as Promise<StyleSpecification>) : undefined,
      )
      .then((json) => (json ? absolute(json, url) : undefined))
      .catch(() => undefined);
    styles.set(url, style);
    // A failure is not kept: the next mount (a reload of the map, the other mode) tries again.
    void style.then((got) => {
      if (!got) styles.delete(url);
    });
  }
  return style;
};

/**
 * The base map style at `url`, prepared for Japan (see `prepareStyle`) and dyed when given a `dye`;
 * undefined while it loads. If the file cannot be fetched here, the address itself, for MapLibre
 * to try and report.
 */
export const useBaseStyle = (
  url: string,
  mask: Data['mask'],
  dye?: MapDye,
): BaseStyle | undefined => {
  const [loaded, setLoaded] = useState<{ url: string; style: StyleSpecification | undefined }>();
  useEffect(() => {
    let current = true;
    void fetchStyle(url).then((style) => {
      if (current) setLoaded({ url, style });
    });
    return () => {
      current = false;
    };
  }, [url]);
  return useMemo(() => {
    if (loaded?.url !== url) return undefined;
    return loaded.style ? prepareStyle(loaded.style, mask, dye) : { style: url, font: {} };
  }, [loaded, url, mask, dye]);
};

/**
 * Japan, roughly: a hand-drawn ring that keeps every Japanese island (Yonaguni, Tsushima, the
 * Ogasawara islands) and leaves out its neighbours. For the setup page, which has no build yet and
 * so no exact mask: enough to keep foreign place names off its small maps.
 */
const ROUGH_JAPAN: GeoJSON.Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [122.7, 23.8],
      [131.5, 23.8],
      [143, 26],
      [143, 31],
      [146.5, 41],
      [146.5, 44.6],
      [142, 45.75],
      [140.6, 45.75],
      [139, 41.5],
      [136, 38],
      [132.5, 36.8],
      [130.2, 35],
      [129.1, 34.75],
      [129, 34],
      [128.3, 33],
      [128.3, 32.2],
      [126, 28.5],
      [123, 26.2],
      [122.7, 24.8],
      [122.7, 23.8],
    ],
  ],
};

/** A base style for the setup page's maps: dyed like the site's, with place names in Japan only. */
export const setupStyle = (style: StyleSpecification, dye?: MapDye): StyleSpecification => {
  const within = ['within', ROUGH_JAPAN] as unknown as ExpressionSpecification;
  return {
    ...style,
    layers: style.layers.map((given): LayerSpecification => {
      const layer = dye ? dyeLayer(given, dye) : given;
      if (layer.type !== 'symbol') return layer;
      return {
        ...layer,
        filter: (layer.filter ? ['all', layer.filter, within] : within) as FilterSpecification,
      };
    }),
  };
};

/**
 * The setup page's base map style at `url`, made ready (`setupStyle`); undefined while it loads,
 * and the address itself if it cannot be fetched here, for MapLibre to try and report.
 */
export const useSetupStyle = (
  url: string,
  dye?: MapDye,
): StyleSpecification | string | undefined => {
  const [loaded, setLoaded] = useState<{ url: string; style: StyleSpecification | undefined }>();
  useEffect(() => {
    let current = true;
    void fetchStyle(url).then((style) => {
      if (current) setLoaded({ url, style });
    });
    return () => {
      current = false;
    };
  }, [url]);
  return useMemo(() => {
    if (loaded?.url !== url) return undefined;
    return loaded.style ? setupStyle(loaded.style, dye) : url;
  }, [loaded, url, dye]);
};
