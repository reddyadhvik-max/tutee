import pack from "./topics/science.js";

export const CONFIG = {
  appName: "Tutee",
  tagline: "learn out loud with Pip",
  persona: "Pip",
  learnerRole: "a curious 10-year-old",
  tutorRole: "a friendly tutor",
  defaultLang: "en",
  features: {
    learn: true,
    teach: true,
    judge: true,
    whisper: true,
  },
  theme: { light: {}, dark: {} },
  pack,
};
