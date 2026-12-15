// Finding the town the weather is for, by name. The search runs on the
// server (Open-Meteo's list of places), so this page talks to nobody else.
import { useState } from 'react';
import { findPlaces, type Place } from './server';

export function PlaceSearch({ choose }: { choose: (place: Place) => void }) {
  const [name, setName] = useState('');
  const [searching, setSearching] = useState(false);
  const [places, setPlaces] = useState<Place[] | null>(null);
  const [told, setTold] = useState('');

  const search = () => {
    const wanted = name.trim();
    if (wanted.length < 2) { setPlaces(null); setTold('Type at least two letters of the town’s name.'); return; }
    setSearching(true);
    setTold('Searching…');
    findPlaces(wanted)
      .then((reply) => {
        setPlaces(reply.places);
        setTold(reply.message ?? (reply.places.length
          ? `${reply.places.length} ${reply.places.length === 1 ? 'place' : 'places'} found. Pick one.`
          : `No place called “${wanted}” found. Check the spelling, or try the English name.`));
      })
      .catch(() => { setPlaces(null); setTold('The dashboard server is not answering.'); })
      .then(() => setSearching(false));
  };

  return (
    <search className="flex flex-col gap-1.5">
      <label htmlFor="place-name" className="font-medium">Find a town</label>
      <div className="flex gap-3">
        {/* Inside the settings form, which a form of its own cannot be: Enter
            searches here instead of saving (not while a word is still being
            composed, as with a Japanese or Chinese keyboard). */}
        <input id="place-name" name="place" type="search" className="field-input min-w-0 flex-1"
               value={name} onChange={(event) => setName(event.target.value)}
               onKeyDown={(event) => {
                 if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
                 event.preventDefault();
                 search();
               }}
               placeholder="Town or city" enterKeyHint="search" autoComplete="off" autoCorrect="off" spellCheck={false}
               aria-describedby="place-told" />
        <button type="button" className="button flex-none" disabled={searching} onClick={search}>
          Search
        </button>
      </div>
      <p id="place-told" role="status" className="text-[0.9375rem] text-muted">{told}</p>
      {!!places?.length && (
        <ul className="overflow-hidden rounded-xl border border-[#5d6570]">
          {places.map((place) => (
            <li key={`${place.latitude},${place.longitude}`} className="border-b border-line last:border-b-0">
              <button type="button"
                      className="flex min-h-12 w-full flex-wrap items-baseline gap-x-3 px-4 py-2.5 text-left hover:bg-raised active:bg-raised"
                      onClick={() => {
                        choose(place);
                        setPlaces(null);
                        setName('');
                        setTold(`${place.name} picked. Save to use it.`);
                      }}>
                <span className="font-medium">{place.name}</span>
                <span className="text-[0.9375rem] text-muted">{place.region}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </search>
  );
}
