/**
 * http-entry.js — runs the real src/http.js in a child process, with the
 * Google client pointed at the fake API from FAKE_GOOGLE_URL.
 */

import { setClient } from "../../src/tasks-api.js";
import { clientFor } from "./fake-google.js";

setClient(clientFor(process.env.FAKE_GOOGLE_URL));
await import("../../src/http.js");
