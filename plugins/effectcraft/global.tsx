import "@work-system/craft-plugin-kit/style.css";
import { startCraftGlobal } from "@work-system/craft-plugin-kit/global";
import { effectcraft } from "./effectcraft.ts";

import { projects } from "./formats.ts";

startCraftGlobal({ ...effectcraft, formats: projects });
