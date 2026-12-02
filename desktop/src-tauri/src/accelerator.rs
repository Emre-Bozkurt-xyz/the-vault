//! The quick-capture hotkey as an accelerator string ("Ctrl+Alt+Space").
//!
//! The page records shortcuts as `Ctrl`, `Alt`, `Shift`, `Super` joined by `+`
//! in that order, then one key (`lib/desktop/settings.ts`). This module decides
//! what the shell accepts and gives it one canonical spelling, before anything
//! reaches the OS. Pure and unit-tested.

/// Longest accelerator string the shell stores; anything longer is not one.
pub const MAX_LEN: usize = 64;

#[derive(Debug, PartialEq, Eq)]
pub enum AcceleratorError {
    /// Not `Modifier+…+Key`: unknown names, a repeated modifier, no key, two keys.
    Invalid,
    /// A key with no modifier, or with Shift only: as a system-wide hotkey it
    /// would swallow ordinary typing in every app.
    NeedsModifier,
}

impl AcceleratorError {
    /// The sentence the Settings page shows under the shortcut.
    pub fn message(&self, raw: &str) -> String {
        let shown = display(raw);
        match self {
            Self::Invalid => format!("{shown} isn't a shortcut Vault can use."),
            Self::NeedsModifier => format!("{shown} needs Ctrl, Alt or Win as well."),
        }
    }
}

/// `raw` trimmed and length-capped, for messages.
fn display(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return "An empty shortcut".to_owned();
    }
    let mut shown: String = trimmed.chars().take(MAX_LEN).collect();
    if trimmed.chars().count() > MAX_LEN {
        shown.push('…');
    }
    shown
}

const NAMED_KEYS: &[&str] = &[
    "Space", "Enter", "Tab", "Backspace", "Delete", "Insert", "Home", "End", "PageUp", "PageDown",
    "Up", "Down", "Left", "Right",
];

/// The canonical spelling of a main key, or `None` if the shell does not accept it.
fn canonical_key(token: &str) -> Option<String> {
    let mut chars = token.chars();
    if let (Some(c), None) = (chars.next(), chars.next()) {
        if c.is_ascii_alphanumeric() {
            return Some(c.to_ascii_uppercase().to_string());
        }
        return None;
    }
    if let Some(n) = token.strip_prefix(['F', 'f']) {
        if let Ok(n @ 1..=24) = n.parse::<u8>() {
            if !n.to_string().eq(&token[1..]) {
                return None; // "F01"
            }
            return Some(format!("F{n}"));
        }
    }
    NAMED_KEYS
        .iter()
        .find(|name| name.eq_ignore_ascii_case(token))
        .map(|name| (*name).to_owned())
}

/// Parses `raw` into its canonical form: modifiers in the order Ctrl, Alt,
/// Shift, Super, then one key, joined by `+` (`"alt + ctrl+space"` →
/// `"Ctrl+Alt+Space"`). `Control`, `Win`, `Meta` and `Cmd` are accepted as
/// aliases. The result parses with `global_hotkey`'s own parser.
pub fn normalize(raw: &str) -> Result<String, AcceleratorError> {
    if raw.len() > MAX_LEN {
        return Err(AcceleratorError::Invalid);
    }
    let tokens: Vec<&str> = raw.split('+').map(str::trim).collect();
    let Some((key, modifiers)) = tokens.split_last() else {
        return Err(AcceleratorError::Invalid);
    };
    // [ctrl, alt, shift, super]
    let mut held = [false; 4];
    for token in modifiers {
        let slot = match token.to_ascii_lowercase().as_str() {
            "ctrl" | "control" => 0,
            "alt" => 1,
            "shift" => 2,
            "super" | "win" | "meta" | "cmd" => 3,
            _ => return Err(AcceleratorError::Invalid),
        };
        if std::mem::replace(&mut held[slot], true) {
            return Err(AcceleratorError::Invalid);
        }
    }
    let key = canonical_key(key).ok_or(AcceleratorError::Invalid)?;
    let [ctrl, alt, shift, sup] = held;
    if !(ctrl || alt || sup) {
        return Err(AcceleratorError::NeedsModifier);
    }
    let mut parts: Vec<&str> = Vec::with_capacity(5);
    for (on, name) in [(ctrl, "Ctrl"), (alt, "Alt"), (shift, "Shift"), (sup, "Super")] {
        if on {
            parts.push(name);
        }
    }
    parts.push(&key);
    Ok(parts.join("+"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::str::FromStr;

    #[test]
    fn canonical_input_is_unchanged() {
        for raw in [
            "Ctrl+Alt+Space",
            "Ctrl+Shift+K",
            "Alt+1",
            "Super+F12",
            "Ctrl+Alt+Shift+Super+PageDown",
            "Ctrl+Up",
            "Alt+F24",
        ] {
            assert_eq!(normalize(raw).as_deref(), Ok(raw), "{raw}");
        }
    }

    #[test]
    fn spelling_and_order_are_normalized() {
        assert_eq!(normalize("alt + ctrl+space").as_deref(), Ok("Ctrl+Alt+Space"));
        assert_eq!(normalize("Control+Alt+k").as_deref(), Ok("Ctrl+Alt+K"));
        assert_eq!(normalize("win+shift+f5").as_deref(), Ok("Shift+Super+F5"));
        assert_eq!(normalize("Shift+Cmd+pageup").as_deref(), Ok("Shift+Super+PageUp"));
    }

    #[test]
    fn every_key_the_page_can_record_is_accepted() {
        // lib/desktop/settings.ts: A-Z, 0-9, F1-F24 and these names.
        let mut keys: Vec<String> = ('A'..='Z').chain('0'..='9').map(String::from).collect();
        keys.extend((1..=24).map(|n| format!("F{n}")));
        keys.extend(NAMED_KEYS.iter().map(|k| (*k).to_owned()));
        for key in keys {
            let accel = format!("Ctrl+Alt+{key}");
            assert_eq!(normalize(&accel).as_deref(), Ok(accel.as_str()));
            // And the OS layer understands the canonical form.
            assert!(tauri_plugin_global_shortcut::Shortcut::from_str(&accel).is_ok(), "{accel}");
        }
    }

    #[test]
    fn rejects_what_it_does_not_know() {
        for raw in [
            "",
            "+",
            "Ctrl+",
            "+K",
            "Ctrl++K",
            "Ctrl+Alt",
            "Ctrl+Ctrl+K",
            "Ctrl+K+L",
            "Hyper+K",
            "Ctrl+Escape",
            "Ctrl+F25",
            "Ctrl+F0",
            "Ctrl+F01",
            "Ctrl+,",
            "Ctrl+é",
            "Ctrl+KeyK",
            "Ctrl+Alt+Space+",
        ] {
            assert_eq!(normalize(raw), Err(AcceleratorError::Invalid), "{raw:?}");
        }
        assert_eq!(normalize(&format!("Ctrl+{}", "A".repeat(MAX_LEN))), Err(AcceleratorError::Invalid));
    }

    #[test]
    fn a_real_modifier_is_required() {
        for raw in ["K", "Space", "Shift+K", "shift+F5"] {
            assert_eq!(normalize(raw), Err(AcceleratorError::NeedsModifier), "{raw}");
        }
    }

    #[test]
    fn messages_are_short_sentences() {
        assert_eq!(
            AcceleratorError::Invalid.message("Ctrl+Escape"),
            "Ctrl+Escape isn't a shortcut Vault can use."
        );
        assert_eq!(
            AcceleratorError::NeedsModifier.message("Shift+K"),
            "Shift+K needs Ctrl, Alt or Win as well."
        );
        assert_eq!(AcceleratorError::Invalid.message("  "), "An empty shortcut isn't a shortcut Vault can use.");
        let long = AcceleratorError::Invalid.message(&"x".repeat(200));
        assert!(long.chars().count() < 100, "{long}");
    }
}
