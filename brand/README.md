# Shelter mark

NakamaLogo.png is the transparent 1024 x 1024 master. NakamaLogo-small.svg is an optical simplification used only at 32 px and below: fuller silhouettes, a thicker sheltering tail and distinct faces.

Generate the platform set with the existing dependency: pnpm tauri icon brand/NakamaLogo.png. Retain the icon-32/128/256/512.png compatibility names. Render the small SVG for every <=32 px PNG and embedded ICO/ICNS image; iOS images keep the generator's white background. Larger sizes always use the shaded master.

Web assets live in packages/ui/public: favicon.ico has 16/32/48 px frames, apple-touch-icon.png is 180 px, and favicon-192.png / favicon-512.png are available for a future manifest. index.html links the favicon and Apple icon. No manifest or tray implementation currently exists.

At 16 px only, use NakamaLogo-16.svg: solid white little wisp and 1 px indigo (#3b2a8a) outlines on both heads. Its 32-unit viewBox uses 2-unit strokes. Replace only the 16 px PNG/ICO payloads and the ICNS is32/s8mk pair; ic11 is 16 pt at 2x (32 physical pixels) and keeps the existing 32 px art. All other frames stay unchanged. The panel selects favicon-32.png at 1x and favicon-192.png at 2x.
