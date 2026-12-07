// Scriptures shown in the picker (app/scriptures.tsx), in carousel order.
// `slug` links an entry to a text in lib/texts.ts; null = not available yet.
// `model` is a gold .glb from assets/models (see scripts/obj-to-gold-glb.py);
// entries without one show a placeholder on the stage.
import { GITA, type TextSlug } from './texts';

export type Scripture = {
  id: string;
  slug: TextSlug | null;
  title: string;
  dialogue: string;   // who speaks: "Krishna & Arjuna"
  structure: string;  // "18 chapters"
  description: string;
  model: number | null; // require('...glb')
  comingSoon?: boolean;
};

export const SCRIPTURES: Scripture[] = [
  {
    id: 'gita',
    slug: GITA,
    title: 'Bhagavad Gita',
    dialogue: 'Krishna & Arjuna',
    structure: '18 chapters',
    description:
      'On the battlefield of Kurukshetra, Krishna counsels a despairing Arjuna on duty, devotion and the nature of the Self: how to act fully without clinging to the fruits of action.',
    model: require('../assets/models/gita.glb'),
  },
  {
    id: 'katha',
    slug: 'kathopanisad',
    title: 'Katha Upanishad',
    dialogue: 'Yama & Nachiketa',
    structure: '2 adhyayas · 6 vallis',
    description:
      'The boy Nachiketa waits three days at the door of Death. Granted three boons, he asks the one question Yama would rather not answer: what remains of us when we die?',
    model: require('../assets/models/katha.glb'),
  },
  {
    id: 'ashtavakra',
    slug: 'astavakragita',
    title: 'Ashtavakra Gita',
    dialogue: 'Janaka & Ashtavakra',
    structure: '20 chapters',
    description:
      'King Janaka questions the sage Ashtavakra and is told he is already free. An uncompromising song of non-duality: you are not the body, nor the mind, but awareness itself.',
    model: require('../assets/models/ashtavakra.glb'),
  },
  {
    id: 'advaita',
    slug: null,
    title: 'Advaita Vedanta',
    dialogue: 'Adi Shankaracharya',
    structure: 'Coming soon',
    description:
      'Shankara’s teaching of non-duality: Brahman alone is real, the world is appearance, and the Self is not other than Brahman.',
    model: require('../assets/models/advaita.glb'),
    comingSoon: true,
  },
];
