// Curated Google Fonts list (Bengali first) for the font picker tool.

export interface FontOption {
  family: string;
  label: string;
  bengali: boolean;
  weights: number[];
}

export const GOOGLE_FONTS: FontOption[] = [
  { family: "Hind Siliguri", label: "Hind Siliguri (বাংলা)", bengali: true, weights: [300, 400, 500, 600, 700] },
  { family: "Noto Sans Bengali", label: "Noto Sans Bengali (বাংলা)", bengali: true, weights: [300, 400, 500, 600, 700, 800] },
  { family: "Noto Serif Bengali", label: "Noto Serif Bengali (বাংলা)", bengali: true, weights: [400, 500, 600, 700, 800] },
  { family: "Baloo Da 2", label: "Baloo Da 2 (বাংলা ডিসপ্লে)", bengali: true, weights: [400, 500, 600, 700, 800] },
  { family: "Tiro Bangla", label: "Tiro Bangla (বাংলা সেরিফ)", bengali: true, weights: [400] },
  { family: "Galada", label: "Galada (বাংলা হাতের লেখা)", bengali: true, weights: [400] },
  { family: "Mina", label: "Mina (বাংলা)", bengali: true, weights: [400, 700] },
  { family: "Roboto", label: "Roboto", bengali: false, weights: [300, 400, 500, 700, 900] },
  { family: "Poppins", label: "Poppins", bengali: false, weights: [300, 400, 500, 600, 700, 800] },
  { family: "Inter", label: "Inter", bengali: false, weights: [300, 400, 500, 600, 700, 800] },
  { family: "Montserrat", label: "Montserrat", bengali: false, weights: [400, 500, 600, 700, 800] },
  { family: "Open Sans", label: "Open Sans", bengali: false, weights: [300, 400, 500, 600, 700, 800] },
  { family: "Lato", label: "Lato", bengali: false, weights: [300, 400, 700, 900] },
  { family: "Playfair Display", label: "Playfair Display", bengali: false, weights: [400, 500, 600, 700, 800] }
];

export function googleFontsCssUrl(font: FontOption): string {
  const family = font.family.replace(/ /g, "+");
  const weights = font.weights.join(";");
  return `https://fonts.googleapis.com/css2?family=${family}:wght@${weights}&display=swap`;
}

export function fontCssSnippet(font: FontOption, weight: number): string {
  return `@import url('${googleFontsCssUrl(font)}');\n\nbody {\n  font-family: '${font.family}', sans-serif;\n  font-weight: ${weight};\n}`;
}

export function fontSpecimenUrl(font: FontOption): string {
  return `https://fonts.google.com/specimen/${font.family.replace(/ /g, "+")}`;
}
