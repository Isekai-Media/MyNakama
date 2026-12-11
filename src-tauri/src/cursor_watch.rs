//! The cursor watch behind the presenter's click-through: the shell reads the cursor in its own
//! process (GetCursorPos, no IPC) every CURSOR_TICK while the window is open and awake, and tells
//! the page only when it moved, or left or entered the window. A still cursor costs the page
//! nothing; the page re-tests a still cursor itself (the companion can walk under it).

use std::time::Duration;

use crate::desktop_feed::Rect;

/// The sample rate while the window is awake: the old page poll's 20 a second, now in-process.
pub const CURSOR_TICK: Duration = Duration::from_millis(50);
/// The event the page hears: the cursor in its CSS pixels, or null outside the window.
pub const CURSOR_EVENT: &str = "presenter-cursor";

/// The window's area in physical screen pixels, and its scale (physical pixels per CSS pixel).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct CursorArea {
    pub work: Rect,
    pub scale: f64,
}

/// A physical screen point → the page's CSS pixels, or None outside the window.
pub fn to_page(cursor: (i32, i32), area: &CursorArea) -> Option<(f64, f64)> {
    let (x, y) = (cursor.0 - area.work.left, cursor.1 - area.work.top);
    let inside = x >= 0 && y >= 0 && x < area.work.width() && y < area.work.height();
    inside.then(|| (f64::from(x) / area.scale, f64::from(y) / area.scale))
}

/// What was last sent: nothing yet, outside, or a physical point inside.
#[derive(Default)]
pub struct CursorWatch {
    last: Option<Option<(i32, i32)>>,
}

impl CursorWatch {
    /// Forget what was sent (the window reopened or woke): the next sample is always sent.
    pub fn reset(&mut self) {
        self.last = None;
    }

    /// One sample: Some(payload) to send, or None when nothing changed (or the read failed).
    pub fn sample(&mut self, cursor: Option<(i32, i32)>, area: &CursorArea) -> Option<Option<(f64, f64)>> {
        let page = to_page(cursor?, area);
        let key = page.and(cursor);
        if self.last == Some(key) {
            return None;
        }
        self.last = Some(key);
        Some(page)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn area() -> CursorArea {
        CursorArea { work: Rect { left: 100, top: 50, right: 2660, bottom: 1442 }, scale: 2.0 }
    }

    #[test]
    fn samples_twenty_times_a_second() {
        assert_eq!(CURSOR_TICK.as_millis(), 50);
    }

    #[test]
    fn a_point_inside_is_in_the_pages_css_pixels() {
        assert_eq!(to_page((300, 250), &area()), Some((100.0, 100.0)));
        assert_eq!(to_page((100, 50), &area()), Some((0.0, 0.0)));
    }

    #[test]
    fn a_point_outside_or_on_the_far_edge_is_none() {
        assert_eq!(to_page((99, 250), &area()), None);
        assert_eq!(to_page((300, 49), &area()), None);
        assert_eq!(to_page((2660, 250), &area()), None);
        assert_eq!(to_page((300, 1442), &area()), None);
    }

    #[test]
    fn the_first_sample_is_always_sent_even_outside() {
        let mut w = CursorWatch::default();
        assert_eq!(w.sample(Some((0, 0)), &area()), Some(None));
        let mut w = CursorWatch::default();
        assert_eq!(w.sample(Some((300, 250)), &area()), Some(Some((100.0, 100.0))));
    }

    #[test]
    fn a_still_cursor_sends_nothing() {
        let mut w = CursorWatch::default();
        w.sample(Some((300, 250)), &area());
        for _ in 0..100 {
            assert_eq!(w.sample(Some((300, 250)), &area()), None);
        }
    }

    #[test]
    fn a_move_inside_is_sent() {
        let mut w = CursorWatch::default();
        w.sample(Some((300, 250)), &area());
        assert_eq!(w.sample(Some((302, 250)), &area()), Some(Some((101.0, 100.0))));
    }

    #[test]
    fn leaving_is_sent_once_and_moving_outside_sends_nothing() {
        let mut w = CursorWatch::default();
        w.sample(Some((300, 250)), &area());
        assert_eq!(w.sample(Some((0, 0)), &area()), Some(None));
        assert_eq!(w.sample(Some((5, 5)), &area()), None);
        assert_eq!(w.sample(None, &area()), None);
        assert_eq!(w.sample(Some((300, 250)), &area()), Some(Some((100.0, 100.0))));
    }

    #[test]
    fn after_a_reset_the_same_point_is_sent_again() {
        let mut w = CursorWatch::default();
        w.sample(Some((300, 250)), &area());
        w.reset();
        assert_eq!(w.sample(Some((300, 250)), &area()), Some(Some((100.0, 100.0))));
    }
}
