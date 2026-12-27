export const MAVIKA_DESIGN = Object.freeze({
  color: {
    light: {
      background: "#F4F6F8", surface: "#FFFFFF", surfaceSoft: "#EDF1F4",
      ink: "#142B3D", muted: "#647789", line: "#D8E0E6",
      primary: "#087F70", primaryText: "#FFFFFF", primarySoft: "#E5F2EE",
      accent: "#159C98", hero: "#102A3D", heroInk: "#F7FAFC",
      heroMuted: "#B9C9D2", danger: "#B44752", shadow: "#071D2F",
      glassSurface: "rgba(255,255,255,0.72)", glassCard: "rgba(255,255,255,0.84)",
      glassBorder: "rgba(255,255,255,0.88)", glassHighlight: "rgba(255,255,255,0.94)",
      glassActive: "rgba(8,127,112,0.12)"
    },
    dark: {
      background: "#0B1722", surface: "#122332", surfaceSoft: "#192D3C",
      ink: "#EDF3F7", muted: "#A0AFBA", line: "#2A4050",
      primary: "#38B995", primaryText: "#062A27", primarySoft: "#183D3A",
      accent: "#4BBDB5", hero: "#0E293A", heroInk: "#F4FAFA",
      heroMuted: "#B3C6CD", danger: "#F08B8F", shadow: "#020B12",
      glassSurface: "rgba(18,35,50,0.78)", glassCard: "rgba(18,35,50,0.88)",
      glassBorder: "rgba(145,207,198,0.24)", glassHighlight: "rgba(255,255,255,0.12)",
      glassActive: "rgba(56,185,149,0.18)"
    }
  },
  type: {
    family: "System",
    weight: { regular: "400", medium: "500", semibold: "600", bold: "700", heavy: "800" },
    size: { micro: 9, caption: 11, body: 14, bodyLarge: 16, title: 20, heading: 24, display: 30 },
    line: { compact: 1.25, normal: 1.45, relaxed: 1.6 },
    tracking: { tight: -0.45, normal: 0, label: 1.1 }
  },
  space: { xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 },
  radius: { control: 10, card: 16, panel: 18, modal: 20, pill: 999 },
  control: { minHeight: 44, buttonHeight: 48, icon: 20, iconSmall: 16, stroke: 1.8 }
});

export const MAVIKA_LIGHT_THEME = Object.freeze({
  name: "Светлая", ...MAVIKA_DESIGN.color.light
});
export const MAVIKA_DARK_THEME = Object.freeze({
  name: "Тёмная", ...MAVIKA_DESIGN.color.dark
});
