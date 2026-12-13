// Signing. The only thing this app signs is a kind:0 profile, and the event is
// assembled here rather than in the webview: there is no "sign whatever this
// is" command for a compromised page to call.
//
// kind:0 is replaceable and published whole, so an edit that forgets a field
// deletes it everywhere. The merge below therefore starts from the event the
// person is replacing and touches only the fields nid edits.

use nostr::prelude::*;
use serde::Deserialize;
use serde_json::{Map, Value};

use crate::secrets;
use crate::store::{Identity, Signer};

#[derive(Deserialize, Clone, Debug)]
pub struct ProfileFields {
    pub picture: String,
    pub about: String,
    pub website: String,
}

/// The one place a signature comes from. A remote signer (NIP-46) is a second
/// arm here: same EventBuilder in, same Event out.
fn sign(identity: &Identity, builder: EventBuilder) -> Result<Event, String> {
    match identity.signer {
        Signer::None => Err("this npub is remembered without a key — add its nsec to sign".into()),
        Signer::Keychain => {
            let keys = Keys::parse(&secrets::get(&identity.npub)?)
                .map_err(|_| "the keychain entry for this npub is not a valid key".to_string())?;
            if keys.public_key().to_hex() != identity.pubkey {
                return Err("the keychain entry belongs to a different npub".into());
            }
            builder
                .finalize(&keys)
                .map_err(|e| format!("could not sign: {e}"))
        }
    }
}

fn check_url(name: &str, value: &str) -> Result<(), String> {
    if value.is_empty() || value.starts_with("https://") || value.starts_with("http://") {
        Ok(())
    } else {
        Err(format!("{name} must start with https:// (or be empty)"))
    }
}

/// Merge the edited fields over `base` and return an unsigned kind:0.
fn build_profile(
    pubkey: &str,
    base: Option<&Event>,
    fields: &ProfileFields,
    now: u64,
) -> Result<EventBuilder, String> {
    let picture = fields.picture.trim();
    let website = fields.website.trim();
    check_url("picture", picture)?;
    check_url("url", website)?;

    let mut content = Map::new();
    let mut tags: Vec<Tag> = Vec::new();
    let mut created_at = now;

    if let Some(ev) = base {
        if ev.kind != Kind::Metadata {
            return Err("the event being replaced is not a kind:0 profile".into());
        }
        if ev.pubkey.to_hex() != pubkey {
            return Err("the event being replaced belongs to a different npub".into());
        }
        ev.verify()
            .map_err(|e| format!("the event being replaced does not verify: {e}"))?;
        content = serde_json::from_str(&ev.content)
            .map_err(|_| "the current profile is not valid JSON, so it can't be merged".to_string())?;
        tags = ev.tags.iter().cloned().collect();

        // Relays keep the newest, so the replacement must be later than what it
        // replaces. One dated in the future can't be beaten honestly.
        let prev = ev.created_at.as_secs();
        if prev > now + 600 {
            return Err("the current profile is dated in the future; relays would keep it".into());
        }
        created_at = now.max(prev + 1);
    }

    for (key, value) in [
        ("picture", picture),
        ("about", fields.about.trim_end()),
        ("website", website),
    ] {
        if value.is_empty() {
            content.shift_remove(key);
        } else {
            content.insert(key.to_string(), Value::String(value.to_string()));
        }
    }

    let body = serde_json::to_string(&content).map_err(|e| e.to_string())?;
    Ok(EventBuilder::new(Kind::Metadata, body)
        .tags(tags)
        .custom_created_at(Timestamp::from(created_at)))
}

pub fn sign_profile(
    identity: &Identity,
    base: Option<Value>,
    fields: &ProfileFields,
) -> Result<Value, String> {
    let base: Option<Event> = base
        .map(serde_json::from_value)
        .transpose()
        .map_err(|e| format!("the event being replaced is malformed: {e}"))?;
    let now = Timestamp::now().as_secs();
    let builder = build_profile(&identity.pubkey, base.as_ref(), fields, now)?;
    let event = sign(identity, builder)?;
    serde_json::to_value(&event).map_err(|e| e.to_string())
}

/// Validate an nsec (bech32 or hex) and return (nsec, npub, hex pubkey).
pub fn parse_secret(input: &str) -> Result<(String, String, String), String> {
    let keys = Keys::parse(input.trim()).map_err(|_| "not a valid nsec".to_string())?;
    let Ok(nsec) = keys.secret_key().to_bech32();
    let Ok(npub) = keys.public_key().to_bech32();
    Ok((nsec, npub, keys.public_key().to_hex()))
}

/// Accept an npub or hex pubkey and return (npub, hex).
pub fn parse_public(input: &str) -> Result<(String, String), String> {
    let pk = PublicKey::parse(input.trim()).map_err(|_| "not a valid npub".to_string())?;
    let Ok(npub) = pk.to_bech32();
    Ok((npub, pk.to_hex()))
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: u64 = 1_800_000_000;

    fn fields(picture: &str, about: &str, website: &str) -> ProfileFields {
        ProfileFields {
            picture: picture.into(),
            about: about.into(),
            website: website.into(),
        }
    }

    fn existing(keys: &Keys, content: &str, at: u64) -> Event {
        EventBuilder::new(Kind::Metadata, content)
            .tags([Tag::parse(["i", "github:someone", "proof"]).unwrap()])
            .custom_created_at(Timestamp::from(at))
            .finalize(keys)
            .unwrap()
    }

    fn merged(keys: &Keys, base: Option<&Event>, f: &ProfileFields) -> Event {
        build_profile(&keys.public_key().to_hex(), base, f, NOW)
            .unwrap()
            .finalize(keys)
            .unwrap()
    }

    #[test]
    fn untouched_fields_and_tags_survive_an_edit() {
        let keys = Keys::generate();
        let base = existing(
            &keys,
            r#"{"name":"x","lud16":"a@b.c","about":"old","bot":false,"custom":{"k":[1]}}"#,
            NOW - 100,
        );
        let ev = merged(&keys, Some(&base), &fields("https://e.x/p.png", "new", ""));
        assert_eq!(
            ev.content,
            r#"{"name":"x","lud16":"a@b.c","about":"new","bot":false,"custom":{"k":[1]},"picture":"https://e.x/p.png"}"#
        );
        assert_eq!(ev.tags.len(), 1);
        assert_eq!(ev.created_at.as_secs(), NOW);
        ev.verify().unwrap();
    }

    #[test]
    fn an_emptied_field_is_removed_not_blanked() {
        let keys = Keys::generate();
        let base = existing(&keys, r#"{"website":"https://a.b","name":"x"}"#, NOW - 1);
        let ev = merged(&keys, Some(&base), &fields("", "", "  "));
        assert_eq!(ev.content, r#"{"name":"x"}"#);
    }

    #[test]
    fn the_replacement_is_always_newer() {
        let keys = Keys::generate();
        let base = existing(&keys, "{}", NOW + 5);
        let ev = merged(&keys, Some(&base), &fields("", "a", ""));
        assert_eq!(ev.created_at.as_secs(), NOW + 6);
        let far = existing(&keys, "{}", NOW + 86_400);
        let pk = keys.public_key().to_hex();
        assert!(build_profile(&pk, Some(&far), &fields("", "a", ""), NOW).is_err());
    }

    #[test]
    fn refuses_a_base_that_is_not_ours_or_not_valid() {
        let (me, other) = (Keys::generate(), Keys::generate());
        let pk = me.public_key().to_hex();
        let f = fields("", "a", "");
        assert!(build_profile(&pk, Some(&existing(&other, "{}", 1)), &f, NOW).is_err());
        assert!(build_profile(&pk, Some(&existing(&me, "not json", 1)), &f, NOW).is_err());
        let mut forged = existing(&me, "{}", 1);
        forged.content = r#"{"lud16":"thief@x"}"#.into();
        assert!(build_profile(&pk, Some(&forged), &f, NOW).is_err());
        let note = EventBuilder::new(Kind::TextNote, "{}").finalize(&me).unwrap();
        assert!(build_profile(&pk, Some(&note), &f, NOW).is_err());
    }

    #[test]
    fn rejects_non_http_links() {
        let pk = Keys::generate().public_key().to_hex();
        assert!(build_profile(&pk, None, &fields("javascript:x", "", ""), NOW).is_err());
        assert!(build_profile(&pk, None, &fields("", "", "example.com"), NOW).is_err());
    }

    #[test]
    fn a_watch_only_npub_cannot_sign() {
        let (npub, pubkey) = parse_public(&Keys::generate().public_key().to_hex()).unwrap();
        let id = Identity { npub, pubkey, label: String::new(), signer: Signer::None };
        assert!(sign_profile(&id, None, &fields("", "a", "")).is_err());
    }
}
