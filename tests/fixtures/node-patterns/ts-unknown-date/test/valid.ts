import { looksValid } from "../src/valid.js";

looksValid(new Date());
looksValid(new Date(""));
looksValid(NaN);
looksValid(null);
