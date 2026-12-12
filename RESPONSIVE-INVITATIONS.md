# Responsive invitation templates

- Put decorative animations inside the section that owns them. Use an isolated stacking context for overlapping cards. Keep noninteractive decorations out of pointer hit testing and keep the title, labels and controls above them.
- Use proportional images with reserved dimensions. Use contain when an entire ornament must be visible. Use cover only for explicitly cropped photography.
- Preserve desktop composition. At narrow widths, fit title cards and opening animations within the viewport and allow names and addresses to wrap. Clip artwork at its own container, where intended.
- Prefer transform and opacity for movement. Pause section animations off screen, cap particle counts on narrow displays and schedule audio loading from user interaction. Keep all information and controls available with reduced motion.
- Render customer changes using the same theme and crop settings in the preview and in the downloaded HTML. Use a standalone export when assets must work offline.
- Check 320, 360, 375, 390, 412, 430, 768, 1024, 1366, 1440 and 1920 CSS pixels in Chromium and WebKit. Exercise long Telugu and English text, opening gestures and buttons, image and audio settings, and verify document overflow and control hit targets. Record browser versions, emulation mode and any physical-device checks separately.
