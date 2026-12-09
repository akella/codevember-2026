/** What every part of the page reads: the time, for whatever moves by itself. */
import { uniform } from "three/tsl";

export const env = {
  /** seconds */
  time: uniform(0),
};
