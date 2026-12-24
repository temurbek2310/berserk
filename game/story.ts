export interface Line { who: string; text: string }

export const INTRO = [
  "Fort Carrow kept forty lamps burning on the drowned moor, so the dead could find their way out of it.",
  "On the longest night of the year a stranger came up the causeway, asking to buy tallow.",
  "The captain said we had none to sell. The stranger looked along the wall, at all of us, and began to count.",
  "Ilse Corrow woke three nights later, under the others.",
];

export const LINES: Record<string, Line[]> = {
  wake: [
    { who: "Ilse", text: "Thirty-nine in the pit. I counted twice. I am the fortieth." },
    { who: "Ilse", text: "Then who lit the windows?" },
  ],
  firstDead: [
    { who: "Ilse", text: "Harl. That's Harl's coat." },
    { who: "Ilse", text: "Stand down, Harl. Please." },
  ],
  curse: [{ who: "Ilse", text: "There's wax under my nails. It's warm. It's mine." }],
  yard: [
    { who: "Ilse", text: "They hung them up to cool. Like Sunday candles." },
    { who: "The Chandler", text: "One short. I have looked and looked, and I am one short." },
  ],
  yardClear: [{ who: "Ilse", text: "The inner gate. It's opening from the other side." }],
  hall: [
    { who: "The Chandler", text: "You ran so warm, little warden. You would not set." },
    { who: "Ilse", text: "Keep talking. I'll find you by it." },
  ],
  boss: [
    { who: "The Chandler", text: "Forty lamps. Forty wicks. Come and be counted." },
  ],
  phase2: [{ who: "The Chandler", text: "Burn, then! Burn! It is all I ever asked of you!" }],
  bossDead: [
    { who: "The Chandler", text: "It was only... so very dark... out there..." },
    { who: "Ilse", text: "I know. That's what the lamps were for." },
  ],
};

/** Lamp tags: each is one of the dead, and what they left unsaid. */
export const TAGS = [
  { name: "Harl Penning", text: "Lamp nine. Whistled on watch, badly. Owed everyone money and paid it back in songs." },
  { name: "Sister Oda", text: "Lamp twenty. She barred the chapel door and stood in front of it, not behind." },
  { name: "Tam and Wyn", text: "Lamps three and four. They asked to share one tag. The captain pretended not to see." },
  { name: "Captain Brandt", text: "Lamp one. He offered the stranger himself, for the rest of us. The stranger took him first." },
];

export const ENDINGS = {
  snuff: [
    "Ilse went along the wall with wet fingers, and said each name before she put it out.",
    "By the thirty-ninth it was fully dark. For the first time in three nights, nothing on the moor was moving.",
    "Then she went down to the causeway, and lit the first lamp.",
  ],
  carry: [
    "Ilse could not do it. She took a light from every one of them, and the wax closed over her hand like a glove.",
    "Thirty-nine voices, warm behind her ribs. They were glad of the company. They were so very hungry.",
    "She went down to the causeway. Far across the water, someone else's windows were lit.",
  ],
};
export const TAG_NOTE = (n: number) =>
  n === 4 ? "She carried every name home." : n ? `She carried ${n} of 4 names home. The moor kept the rest.` : "She could not bring back a single name.";
