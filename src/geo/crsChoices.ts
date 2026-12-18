/** Coordinate systems offered in pickers: the UTM zones on NAD83 and WGS84 that cover the conterminous US. */
export const CRS_CHOICES: readonly { code: string; label: string }[] = [
  ...Array.from({ length: 10 }, (_, k) => ({ code: `EPSG:${26910 + k}`, label: `NAD83 / UTM zone ${10 + k}N` })),
  ...Array.from({ length: 10 }, (_, k) => ({ code: `EPSG:${32610 + k}`, label: `WGS 84 / UTM zone ${10 + k}N` })),
];
