// The cover a page wears while it loads (the marks are in the page, the look in loader.css). `?loader` keeps it on.
const cover = () => document.getElementById("loader");

/** The first picture is on its way: the cover goes once the card has drawn it */
export function unveil(device: GPUDevice) {
  const el = cover();
  if (!el || el.dataset.going || new URLSearchParams(location.search).has("loader")) return;
  el.dataset.going = "1";
  device.queue.onSubmittedWorkDone().then(() => {
    el.classList.add("done");
    setTimeout(() => el.remove(), 1200);
  });
}

/** It will not start: say so, rather than go on for ever */
export function stuck(why: string) {
  const el = cover();
  if (!el) return;
  el.classList.add("failed");
  const note = el.querySelector("small");
  if (note) note.textContent = why;
}
