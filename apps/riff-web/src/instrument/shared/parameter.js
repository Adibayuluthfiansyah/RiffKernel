export function normParam({ min, max, unit }, value) {
  return unit === "Hz"
    ? Math.log(Math.max(min, value) / min) / Math.log(max / min)
    : (value - min) / (max - min);
}

export function denormParam({ min, max, unit }, fraction) {
  const f = Math.max(0, Math.min(1, fraction));
  const value = unit === "Hz" ? min * (max / min) ** f : min + f * (max - min);
  return unit === "mode" ? Math.round(value) : Math.round(value * 10) / 10;
}

export function startDialDrag(param, value, y) {
  let fraction = normParam(param, value);
  return event => {
    const delta = (y - event.clientY) / (event.shiftKey ? 560 : 155);
    fraction = Math.max(0, Math.min(1, fraction + delta));
    y = event.clientY;
    return denormParam(param, fraction);
  };
}
