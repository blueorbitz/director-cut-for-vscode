// Download the browser Remotion renders with, if it is not there yet.
import { ensureBrowser } from "@remotion/renderer";
await ensureBrowser();
console.log("browser ready");