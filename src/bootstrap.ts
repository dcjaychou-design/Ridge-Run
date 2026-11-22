import { acquireSaveWriter } from "./storage";

// Establish the document's save permissions before main loads or migrates data.
void acquireSaveWriter().then(() => import("./main"));
