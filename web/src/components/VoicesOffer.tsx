import { useState } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { api, type Person, type Space, type Speaker } from "../api.ts";
import { libraryChanged } from "../library.ts";
import { VoiceFace } from "./VoicesMenu.tsx";

/** « Reconnaître ces voix la prochaine fois ? » (ADR 0103): after a voice is named in a
 *  space that does not recognise voices, once per space. Yes turns recognition on; the
 *  answer (yes or no) is kept by the space, so it is never asked again. */
export function VoicesOffer({
  space,
  voices,
  people,
}: {
  space: Space;
  /** The voices named in this session: their faces on the card. */
  voices: Speaker[];
  people: Person[];
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const answer = async (yes: boolean) => {
    setBusy(true);
    try {
      // One request: recognition on and the card answered together, or neither.
      await api.updateSpace(
        space.id,
        yes
          ? { voice_recognition: true, voice_recognition_offered: true }
          : { voice_recognition_offered: true },
      );
      setError(null);
      libraryChanged();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section
      className="cl-voices-offer"
      role="dialog"
      aria-label="Reconnaître ces voix la prochaine fois ? (bêta)"
    >
      <span className="cl-voices-offer__head">
        <span className="cl-faces">
          {voices.slice(0, 4).map((v) => (
            <VoiceFace key={v.label} voice={v} people={people} size="md" />
          ))}
        </span>
        <Badge label="Bêta" />
      </span>
      <b className="cl-voices-offer__title">Reconnaître ces voix la prochaine fois ?</b>
      <p className="cl-voices-offer__text">
        Coulisses proposera leur nom, vous confirmerez. Leur empreinte reste sur ce Mac.
      </p>
      {error && (
        <p className="cl-voices-offer__error" role="alert">
          {error}
        </p>
      )}
      <span className="cl-voices-offer__actions">
        <Button label="Non" isDisabled={busy} clickAction={() => void answer(false)} />
        <Button
          variant="primary"
          label="Oui"
          isDisabled={busy}
          clickAction={() => void answer(true)}
        />
      </span>
    </section>
  );
}
