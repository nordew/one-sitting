// Background tabs throttle page timers to as little as once a minute. Worker timers are not throttled.
let id;
onmessage = (e) => {
  clearInterval(id);
  if (e.data) id = setInterval(() => postMessage(0), 250);
};
