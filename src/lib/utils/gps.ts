export const decimalToRational = (decimal: number): [[number, number], [number, number], [number, number]] => {
  const absolute = Math.abs(decimal);
  const degrees = Math.floor(absolute);
  const minutesNotTruncated = (absolute - degrees) * 60;
  const minutes = Math.floor(minutesNotTruncated);
  const seconds = Math.floor((minutesNotTruncated - minutes) * 60 * 100);

  return [
    [degrees, 1],
    [minutes, 1],
    [seconds, 100],
  ];
};

export const getGpsDirection = (decimal: number, isLatitude: boolean): string => {
  if (isLatitude) {
    return decimal >= 0 ? "N" : "S";
  }
  return decimal >= 0 ? "E" : "W";
};
