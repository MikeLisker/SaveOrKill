import {musicMetadata} from './musicMetadata.js';
import {clean,validVersion,excludedRecording} from './songRules.js';
import type {Fact} from './musicHistory.js';
import {releaseKey} from './factRotation.js';
import { fisherYatesShuffle } from './shuffle.js';
import axios from 'axios';
import type { Song } from './types.js';

// Sólo metadatos. Las muestras aleatorias se vuelven a elegir en cada partida.
type Metadata = { blocked:boolean; data: { data: any[] } };
const pending = new Map<string, Promise<Metadata>>();
const catalog = new Map<string, { expires: number; value: Metadata }>();
export async function metadata(url: string, options: {params?: Record<string, unknown>} = {}): Promise<Metadata> {
  const key = url + JSON.stringify(options.params);
  const hit = catalog.get(key);
  if (hit && hit.expires > Date.now()) return hit.value;
  const running = pending.get(key);
  if (running) return running;
  const request = musicMetadata(url, { ...options, timeout: 6000 }).then(({data}) => {
    if (data?.error) console.warn('[Deezer]', data.error.code, data.error.type);
    const value = { blocked: /\/album\/\d+$/.test(url) && (!data || !!data.error || !data.genres || excludedRecording(data)), data: { data: Array.isArray(data?.data) ? data.data : (data?.genres?.data??[]) } };
    if (value.data.data.length) {
      if (catalog.size >= 512) catalog.delete(catalog.keys().next().value!);
      // Identidad y etiquetas cambian con menos frecuencia que los enlaces de previews.
      const ttl=url.endsWith('/search/artist')||/\/album\/\d+$/.test(url)?3600000:300000;
      catalog.set(key, {expires: Date.now() + ttl, value});
    }
    return value;
  }).finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}

const DEEZER_API = 'https://api.deezer.com';

/**
 * Calcula un score de similitud entre dos nombres de artista (0-1)
 */
export function calculateMatchScore(requested: string, returned: string): number {
  const norm1 = normalizeName(requested);
  const norm2 = normalizeName(returned);
  
  if (norm1 === norm2) return 1.0;
  
  // Substring matching - MÁS RESTRICTIVO
  if (norm1.includes(norm2) || norm2.includes(norm1)) {
    const shorter = norm1.length < norm2.length ? norm1 : norm2;
    const longer = norm1.length < norm2.length ? norm2 : norm1;
    
    // Si uno es substring pero el largo es significativamente más grande (>30%),
    // probablemente sea otro artista (ej: "prince" vs "princeroyce")
    if (longer.length > shorter.length * 1.3) {
      // Penalizar substring parcial
      return 0.65;
    }
    
    return 0.95;
  }
  
  const parts1 = norm1.split(/\s+/).filter(p => p.length > 2);
  const parts2 = norm2.split(/\s+/).filter(p => p.length > 2);
  
  if (parts1.length === 0 || parts2.length === 0) return 0;
  
  const commonParts = parts1.filter(p => parts2.includes(p));
  const overlapRatio = commonParts.length / Math.max(parts1.length, parts2.length);
  
  if (overlapRatio >= 0.5) return 0.8 + (overlapRatio * 0.15);
  return Math.max(0, overlapRatio * 0.6);
}

function normalizeName(name: string): string {
  return name.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').replace(/[^\p{L}\p{N}]/gu,'');
}

export function artistMatchesSelection(selectedArtist: string, actualArtist: string): boolean {
  const selectedNormalized = normalizeName(selectedArtist);
  const actualNormalized = normalizeName(actualArtist);

  if (selectedNormalized === actualNormalized) {
    return true;
  }

  const aliases = ARTIST_NAME_ALIASES[selectedArtist] || [];
  if (aliases.some(alias => normalizeName(alias) === actualNormalized)) {
    return true;
  }

  const reverseAliases = Object.entries(ARTIST_NAME_ALIASES).find(([, values]) =>
    values.some(alias => normalizeName(alias) === selectedNormalized)
  );

  if (reverseAliases) {
    const [canonicalName, canonicalAliases] = reverseAliases;
    if (normalizeName(canonicalName) === actualNormalized) {
      return true;
    }
    if (canonicalAliases.some(alias => normalizeName(alias) === actualNormalized)) {
      return true;
    }
  }

  return calculateMatchScore(selectedArtist, actualArtist) >= 0.95;
}


function normalizeSongIdentity(name: string, artist: string): string {
  const cleanName = name
    .toLowerCase()
    .replace(/\([^)]*\)/g, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  const cleanArtist = artist
    .toLowerCase()
    .replace(/feat\.?/g, ',')
    .replace(/ft\.?/g, ',')
    .replace(/ x /g, ',')
    .replace(/&/g, ',')
    .split(',')
    .map((part) => part.replace(/[^a-z0-9]+/g, ' ').trim())
    .filter(Boolean)
    .sort()
    .join('|');
  return `${cleanName}::${cleanArtist}`;
}

const ARTIST_NAME_ALIASES: { [key: string]: string[] } = {
  'The Beatles': ['The Beatles', 'Beatles', 'The Fab Four'],
  'The Rolling Stones': ['The Rolling Stones', 'Rolling Stones', 'The Stones'],
  'Led Zeppelin': ['Led Zeppelin', 'Led Zepplin', 'Led-Zeppelin'],
  'Pink Floyd': ['Pink Floyd', 'The Pink Floyd'],
  'David Bowie': ['David Bowie', 'Bowie', 'David Robert Jones'],
  'The Who': ['The Who', 'Who', 'The Who Sings'],
  'AC/DC': ['AC/DC', 'ACDC', 'AC DC', 'acdc'],
  'Metallica': ['Metallica', 'METALLICA'],
  'Aerosmith': ['Aerosmith', 'AEROSMITH'],
  'Guns N\' Roses': ['Guns N\' Roses', 'Guns N Roses', 'Guns and Roses', 'Guns Roses'],
  'Queen': ['Queen', 'Queen Greatest Hits'],
  'Jimi Hendrix': ['Jimi Hendrix', 'Jimi Hendrix Experience', 'Hendrix'],
  'Deep Purple': ['Deep Purple', 'Deep Purpel'],
  'The Doors': ['The Doors', 'Doors'],
  'U2': ['U2', 'U 2'],
  'Bruce Springsteen': ['Bruce Springsteen', 'Springsteen', 'Bruce Frederick Springsteen'],
  'Fleetwood Mac': ['Fleetwood Mac', 'Fleetwood-Mac', 'Fleetwood'],
  'The Police': ['The Police', 'Police'],
  'Dire Straits': ['Dire Straits', 'Dire Strait'],
  'Black Sabbath': ['Black Sabbath', 'Black Sabbath and More'],
  'Iron Maiden': ['Iron Maiden', 'IRON MAIDEN'],
  'Pearl Jam': ['Pearl Jam', 'Pearl-Jam'],
  'Radiohead': ['Radiohead', 'Radiohead Thom Yorke'],
  'Linkin Park': ['Linkin Park', 'Linkin-Park'],
  'Bon Jovi': ['Bon Jovi', 'Bon-Jovi'],
  'Van Halen': ['Van Halen', 'Van-Halen', 'Vanhalen'],
  'Red Hot Chili Peppers': ['Red Hot Chili Peppers', 'Red Hot Chilli Peppers', 'RHCP'],
  'Journey': ['Journey', 'Journey Band'],
  'The Kinks': ['The Kinks', 'Kinks'],
  'Genesis': ['Genesis', 'Genesis Plus'],
  'Elton John': ['Elton John', 'Elton', 'Reginald Kenneth Dwight'],
  'Nirvana': ['Nirvana', 'Nirvana Kurt Cobain'],
  'George Michael': ['George Michael', 'George Michael Careless'],
  'Muse': ['Muse', 'MUSE', 'Muse Simulation'],
  'Foo Fighters': ['Foo Fighters', 'Foo-Fighters'],
  'Green Day': ['Green Day', 'Green-Day'],
  'Coldplay': ['Coldplay', 'Cold-Play'],
  'Oasis': ['Oasis', 'Oasis (What\'s the Story)'],
  'Blur': ['Blur', 'Blur Damon Albarn'],
  'The Beach Boys': ['The Beach Boys', 'Beach Boys', 'Beach Boys The']
};

// Selección editorial por género, sin orden de prioridad.
export const GENRE_ARTISTS: Record<string,string[]> = {
  // https://everynoise.com/engenremap-reggae.html
  "reggae": [
    "Bob Marley", "Peter Tosh", "Burning Spear", "Jimmy Cliff", "Steel Pulse", "Black Uhuru",
    "Bunny Wailer", "Gregory Isaacs", "Dennis Brown", "Toots and the Maytals", "Alpha Blondy", "Lucky Dube",
    "Yellowman", "Sizzla", "Buju Banton", "The Abyssinians", "Culture", "Israel Vibration",
    "Max Romeo", "The Gladiators", "Inner Circle", "Jacob Miller", "Barrington Levy", "Eek-A-Mouse",
    "Althea & Donna", "Capleton", "Damian Marley", "Ziggy Marley", "Protoje", "Chronixx",
    "Shaggy", "Sean Paul", "UB40", "Musical Youth", "Eddy Grant", "Collie Buddz",
    "Matisyahu", "Beres Hammond", "Garnett Silk", "Third World", "Bob Marley & The Wailers", "SOJA",
    "Ini Kamoze", "Big Mountain", "Stephen Marley", "Alborosie", "The Wailers", "Toots & The Maytals",
    "10 Ft. Ganja Plant", "Anthony B", "Maxi Priest", "John Holt", "Althea And Donna", "Ky-Mani Marley",
    "Groundation", "Wailing Souls", "The Viceroys", "Bob Andy", "The Upsetters", "Desmond Dekker"
  ],
  // https://everynoise.com/engenremap-reggaeton.html
  "reggaeton": [
    "Daddy Yankee", "Don Omar", "Bad Bunny", "J Balvin", "Wisin y Yandel", "Arcángel",
    "Farruko", "Anitta", "Jhay Cortez", "Ozuna", "Tego Calderon", "Ivy Queen",
    "Zion & Lennox", "Nicky Jam", "Plan B", "Vico C", "Alexis & Fido", "Rauw Alejandro",
    "Karol G", "Maluma", "Myke Towers", "Feid", "De La Ghetto", "Chencho Corleone",
    "Yandel", "Tito El Bambino", "Nengo Flow", "Ryan Castro", "Blessd", "El Alfa",
    "Luny Tunes", "Natti Natasha", "Becky G", "Sech", "Mora", "Manuel Turizo",
    "Bryant Myers", "Cosculluela", "Baby Rasta & Gringo", "Calle 13", "Quevedo", "Anuel AA",
    "Jhayco", "Sebastian Yatra", "Tainy", "Reik", "Wisin & Yandel", "Jay Wheeler",
    "Darell", "Danny Ocean", "Piso 21", "Justin Quiles", "Lenny Tavárez", "Brray",
    "Yng Lvcas", "Dalex", "Brytiago", "DJ Luian", "Tony Dize", "Noriel"
  ],
  // https://everynoise.com/engenremap-punk.html
  "punk": [
    "The Ramones", "Sex Pistols", "The Clash", "Dead Kennedys", "Black Flag", "Minor Threat",
    "The Damned", "Buzzcocks", "Joy Division", "Descendents", "Bad Brains", "Fugazi",
    "Social Distortion", "The Adicts", "Crass", "Circle Jerks", "Stiff Little Fingers", "Sham 69",
    "The Stooges", "Misfits", "Pennywise", "NOFX", "Bad Religion", "Rancid",
    "The Exploited", "Discharge", "GBH", "Anti-Flag", "Rise Against", "Television",
    "Green Day", "The Offspring", "Blink-182", "Sum 41", "Flogging Molly", "Dropkick Murphys",
    "Patti Smith", "X", "The Germs", "Subhumans", "Jimmy Eat World", "AFI",
    "Siouxsie and the Banshees", "Danzig", "The Cramps", "The Pogues", "Violent Femmes", "The Jam",
    "Alkaline Trio", "The Specials", "Goldfinger", "Suicidal Tendencies", "Millencolin", "The Interrupters",
    "Less Than Jake", "The Mighty Mighty Bosstones", "The Replacements", "Reel Big Fish", "Against Me!", "Me First and the Gimme Gimmes"
  ],
  // https://everynoise.com/engenremap-hiphop.html
  "hip-hop": [
    "Tupac", "The Notorious B.I.G", "Nas", "Jay-Z", "Eminem", "Dr. Dre",
    "Rakim", "KRS-One", "Run-D.M.C", "LL Cool J", "Snoop Dogg", "Kendrick Lamar",
    "Kanye West", "Wu-Tang Clan", "Public Enemy", "A Tribe Called Quest", "Outkast", "Ice Cube",
    "50 Cent", "J. Cole", "Andre 3000", "Big Daddy Kane", "Slick Rick", "Mos Def",
    "Common", "Method Man", "Ghostface Killah", "Lauryn Hill", "Busta Rhymes", "DMX",
    "Drake", "Travis Scott", "Tyler the Creator", "Lil Wayne", "Future", "Cardi B",
    "Nicki Minaj", "Mac Miller", "Post Malone", "A$AP Rocky", "21 Savage", "Lil Uzi Vert",
    "Lil Durk", "NF", "Offset", "2Pac", "Childish Gambino", "Kid Cudi",
    "Baby Keem", "Wiz Khalifa", "DaBaby", "Tyga", "DJ Khaled", "Migos",
    "JID", "Ty Dolla $ign", "Anderson .Paak", "Chief Keef", "MF DOOM", "Meek Mill"
  ],
  // https://everynoise.com/engenremap-rap.html
  "rap": [
    "Tupac", "The Notorious B.I.G", "Nas", "Jay-Z", "Eminem", "Dr. Dre",
    "Rakim", "KRS-One", "Run-D.M.C", "LL Cool J", "Snoop Dogg", "Kendrick Lamar",
    "Kanye West", "Wu-Tang Clan", "Public Enemy", "A Tribe Called Quest", "Outkast", "Ice Cube",
    "50 Cent", "J. Cole", "Andre 3000", "Big Daddy Kane", "Slick Rick", "Mos Def",
    "Common", "Method Man", "Ghostface Killah", "Lauryn Hill", "Busta Rhymes", "DMX",
    "Drake", "Travis Scott", "Tyler the Creator", "Lil Wayne", "Future", "Cardi B",
    "Nicki Minaj", "Mac Miller", "Post Malone", "A$AP Rocky", "SZA", "21 Savage",
    "Metro Boomin", "Juice WRLD", "Chris Brown", "Lil Baby", "Playboi Carti", "Jack Harlow",
    "Brent Faiyaz", "Lil Uzi Vert", "Gunna", "YoungBoy Never Broke Again", "Lil Durk", "Young Thug",
    "Lil Tecca", "Pop Smoke", "Polo G", "Kodak Black", "Trippie Redd", "Tory Lanez"
  ],
  // https://everynoise.com/engenremap-classicrock.html  https://everynoise.com/engenremap-rock.html
  "rock": [
    "The Beatles", "The Rolling Stones", "Led Zeppelin", "Pink Floyd", "David Bowie", "The Who",
    "AC/DC", "Metallica", "Aerosmith", "Guns N' Roses", "Queen", "Jimi Hendrix",
    "Deep Purple", "The Doors", "U2", "Bruce Springsteen", "Fleetwood Mac", "The Police",
    "Dire Straits", "Black Sabbath", "Iron Maiden", "Pearl Jam", "Kiss", "Motörhead",
    "Bon Jovi", "Van Halen", "ZZ Top", "Journey", "The Kinks", "The Animals",
    "Nirvana", "The Allman Brothers Band", "Foo Fighters", "Ramones", "Oasis", "Blur",
    "The Beach Boys", "The Clash", "Santana", "Creedence Clearwater Revival", "Rush", "blink-182",
    "Eagles", "Scorpions", "TOTO", "Alice in Chains", "The Smashing Pumpkins", "Lynyrd Skynyrd",
    "System Of A Down", "Megadeth", "Van Morrison", "Bring Me The Horizon", "Soundgarden", "Billy Idol",
    "Def Leppard", "Bob Dylan", "Deftones", "Eric Clapton", "Supertramp", "Whitesnake"
  ],
  // https://everynoise.com/engenremap-pop.html  https://everynoise.com/engenremap-poprock.html
  "pop": [
    "Michael Jackson", "Madonna", "Britney Spears", "The Weeknd", "Ariana Grande", "Taylor Swift",
    "Lady Gaga", "Beyonce", "Mariah Carey", "Billie Eilish", "Olivia Rodrigo", "Sabrina Carpenter",
    "Chappell Roan", "Gracie Abrams", "Justin Bieber", "Katy Perry", "Adele", "Rihanna",
    "Bruno Mars", "Ed Sheeran", "Harry Styles", "Dua Lipa", "Prince", "George Michael",
    "Whitney Houston", "Celine Dion", "Elton John", "ABBA", "Cher", "Justin Timberlake",
    "Coldplay", "Sam Smith", "Miley Cyrus", "Doja Cat", "Lana Del Rey", "Sia",
    "Demi Lovato", "Selena Gomez", "Shawn Mendes", "Camila Cabello", "Avril Lavigne", "Keane",
    "Train", "The Goo Goo Dolls", "SZA", "The Fray", "Backstreet Boys", "Kelly Clarkson",
    "P!nk", "Post Malone", "Alanis Morissette", "Snow Patrol", "WALK THE MOON", "No Doubt",
    "The Cardigans", "Matchbox Twenty", "Dido", "Kylie Minogue", "One Direction", "Imagine Dragons"
  ],
  // https://everynoise.com/engenremap-jazz.html
  "jazz": [
    "Miles Davis", "John Coltrane", "Ella Fitzgerald", "Duke Ellington", "Charlie Parker", "Billie Holiday",
    "Thelonious Monk", "Louis Armstrong", "Oscar Peterson", "Herbie Hancock", "Charles Mingus", "Dave Brubeck",
    "Count Basie", "Dizzy Gillespie", "Sarah Vaughan", "Wes Montgomery", "Stan Getz", "Chet Baker",
    "Bill Evans", "Art Blakey", "Nina Simone", "Nat King Cole", "Django Reinhardt", "Chick Corea",
    "Wayne Shorter", "Benny Goodman", "Sun Ra", "Dexter Gordon", "Ornette Coleman", "Bud Powell",
    "Norah Jones", "Diana Krall", "Kamasi Washington", "Esperanza Spalding", "Gregory Porter", "Wynton Marsalis",
    "Stacey Kent", "Jamie Cullum", "Pat Metheny", "Quincy Jones", "Robert Glasper", "Oscar Peterson Trio",
    "The Dave Brubeck Quartet", "John Coltrane Quartet", "Keith Jarrett", "Ben Webster", "Bill Evans Trio", "Charlie Parker Quartet",
    "Lester Young", "Paul Desmond", "Cannonball Adderley", "Bud Powell Trio", "Coleman Hawkins", "Pat Metheny Group",
    "Miles Davis Quintet", "Erroll Garner", "Sonny Rollins", "Snarky Puppy", "McCoy Tyner", "Hank Mobley"
  ],
  // https://everynoise.com/engenremap-blues.html
  "blues": [
    "B.B. King", "Muddy Waters", "Howlin' Wolf", "Bessie Smith", "Robert Johnson", "John Lee Hooker",
    "Albert King", "Etta James", "Buddy Guy", "Willie Dixon", "Stevie Ray Vaughan", "T-Bone Walker",
    "Elmore James", "Son House", "Blind Willie McTell", "Ma Rainey", "Lightnin' Hopkins", "Freddie King",
    "Junior Wells", "Lead Belly", "Otis Rush", "Big Maceo Merriweather", "Gary Clark Jr.", "Joe Bonamassa",
    "Taj Mahal", "Koko Taylor", "Bobby \"Blue\" Bland", "Memphis Slim", "Skip James", "Pinetop Perkins",
    "Rory Gallagher", "Johnny Winter", "Bonnie Raitt", "Derek Trucks", "Susan Tedeschi", "Keb' Mo'",
    "Big Mama Thornton", "Mississippi John Hurt", "Charley Patton", "Lightnin' Slim", "Chuck Berry", "J.J. Cale",
    "Derek & The Dominos", "Little Richard", "Booker T. & the M.G.'s", "Big Brother & The Holding Company", "Canned Heat", "The Blues Brothers",
    "Jeff Beck", "Dr. John", "Kenny Wayne Shepherd", "Robert Cray", "Sonny Boy Williamson II", "Jimmie Vaughan",
    "Albert Collins", "Jonny Lang", "Ry Cooder", "Blind Faith", "Bo Diddley", "Fenton Robinson"
  ],
  // https://everynoise.com/engenremap-kpop.html
  "k-pop": [
    "BTS", "BLACKPINK", "EXO", "Stray Kids", "TWICE", "Red Velvet",
    "iKON", "Seventeen", "Girl's Generation", "Super Junior", "BIGBANG", "SHINee",
    "NewJeans", "IVE", "LE SSERAFIM", "TXT", "ATEEZ", "NCT 127",
    "ENHYPEN", "ITZY", "Aespa", "MAMAMOO", "Monsta X", "2NE1",
    "TVXQ!", "Wonder Girls", "GOT7", "PSY", "IU", "Rain",
    "G-Dragon", "Taemin", "Sunmi", "Chungha", "Zico", "Day6",
    "The Boyz", "NMIXX", "BABYMONSTER", "FIFTY FIFTY", "Jung Kook", "Jimin",
    "TOMORROW X TOGETHER", "JENNIE", "LISA", "JIN", "j-hope", "BAEKHYUN",
    "JISOO", "D.O.", "HWASA", "JEON SOMI", "AKMU", "The Rose",
    "NCT U", "BIBI", "TAEYEON", "TAEYANG", "LeeHi", "Jay Park"
  ],
  // https://everynoise.com/engenremap-rb.html
  "r&b": [
    "Usher", "R. Kelly", "Boyz II Men", "TLC", "Aaliyah", "Outkast",
    "Ne-Yo", "Mary J. Blige", "Erykah Badu", "Bryson Tiller", "Marvin Gaye", "Stevie Wonder",
    "Aretha Franklin", "Ray Charles", "Whitney Houston", "Luther Vandross", "Alicia Keys", "SZA",
    "Frank Ocean", "The Weeknd", "D'Angelo", "Maxwell", "Toni Braxton", "Ginuwine",
    "Monica", "Brandy", "Chris Brown", "Summer Walker", "H.E.R.", "Jali",
    "Solange", "Janelle Monae", "Miguel", "Kehlani", "Giveon", "Brent Faiyaz",
    "Lucky Daye", "Victoria Monet", "Tems", "Teyana Taylor", "Beyoncé", "Michael Jackson",
    "Tory Lanez", "PARTYNEXTDOOR", "Megan Thee Stallion", "Ty Dolla $ign", "Jhené Aiko", "6LACK",
    "Jorja Smith", "Big Sean", "Ms. Lauryn Hill", "Destiny's Child", "Jeremih", "T-Pain",
    "Ciara", "Ella Mai", "Keyshia Cole", "Normani", "Jacquees", "Justine Skye"
  ],
  // https://everynoise.com/engenremap-electronica.html
  "electronic": [
    "Daft Punk", "The Chemical Brothers", "Aphex Twin", "Fatboy Slim", "Moby", "Deadmau5",
    "Skrillex", "David Guetta", "Avicii", "Tiësto", "Kraftwerk", "Brian Eno",
    "Jean-Michel Jarre", "The Prodigy", "LCD Soundsystem", "Justice", "Disclosure", "Flying Lotus",
    "Burial", "Four Tet", "Bonobo", "Massive Attack", "Portishead", "Boards of Canada",
    "Orbital", "Underworld", "Vangelis", "Flume", "Zedd", "Kygo",
    "Jamie xx", "Kaytranada", "Nicolas Jaar", "Jon Hopkins", "Moderat", "Mount Kimbie",
    "Amon Tobin", "Squarepusher", "Autechre", "Richie Hawtin", "Maribou State", "Metronomy",
    "Paul Kalkbrenner", "Björk", "Thievery Corporation", "Bicep", "Quantic", "Morcheeba",
    "DJ Shadow", "Röyksopp", "Nils Frahm", "Air", "Faithless", "Little Dragon",
    "Nightmares On Wax", "Tycho", "Zero 7", "Groove Armada", "WhoMadeWho", "Caribou"
  ],
  // https://everynoise.com/engenremap-popdance.html
  "dance": [
    "Daft Punk", "Fatboy Slim", "David Guetta", "Calvin Harris", "Diplo", "Avicii",
    "Tiësto", "Deadmau5", "The Chemical Brothers", "Hardwell", "Armin van Buuren", "Swedish House Mafia",
    "Marshmello", "Martin Garrix", "Zedd", "Kygo", "Robin Schulz", "Major Lazer",
    "Clean Bandit", "The Chainsmokers", "Cascada", "Alice Deejay", "Vengaboys", "Bob Sinclar",
    "Eric Prydz", "Paul van Dyk", "Benny Benassi", "Rufus Du Sol", "Fred again..", "Fisher",
    "Peggy Gou", "Honey Dijon", "Dom Dolla", "Purple Disco Machine", "CamelPhat", "Duke Dumont",
    "Gorgon City", "Jax Jones", "Oliver Heldens", "Meduza", "DJ Snake", "Lost Frequencies",
    "Skrillex", "R3HAB", "Jonas Blue", "Becky Hill", "Alesso", "Joel Corry",
    "Topic", "Ella Henderson", "Felix Jaehn", "ILLENIUM", "Kungs", "Galantis",
    "Steve Aoki", "Sigala", "James Hype", "Ofenbach", "Loud Luxury", "Mike Posner"
  ],
  // https://everynoise.com/engenremap-edm.html
  "edm": [
    "Daft Punk", "David Guetta", "Avicii", "Tiësto", "Deadmau5", "Hardwell",
    "Diplo", "Zedd", "Calvin Harris", "Martin Garrix", "Steve Aoki", "Skrillex",
    "Marshmello", "The Chainsmokers", "DJ Snake", "Alan Walker", "Afrojack", "Alesso",
    "Kaskade", "Above & Beyond", "Seven Lions", "Illenium", "REZZ", "Alison Wonderland",
    "Flume", "Dillon Francis", "Porter Robinson", "Madeon", "Gryffin", "Don Diablo",
    "W&W", "Nicky Romero", "KSHMR", "Vicetone", "Yellow Claw", "Galantis",
    "Lost Frequencies", "San Holo", "Sub Focus", "Pendulum", "Kygo", "Fred again..",
    "Major Lazer", "Swedish House Mafia", "Robin Schulz", "MEDUZA", "R3HAB", "Armin van Buuren",
    "Felix Jaehn", "Jax Jones", "Disclosure", "Kungs", "Sigala", "ODESZA",
    "Loud Luxury", "Dimitri Vegas & Like Mike", "Sam Feldt", "VINAI", "twocolors", "Sofi Tukker"
  ],
  // https://everynoise.com/engenremap-indierock.html
  "indie": [
    "The Strokes", "Djo", "Arctic Monkeys", "Arcade Fire", "The National", "Interpol",
    "Vampire Weekend", "Foster the People", "Cold War Kids", "Phoenix", "Two Door Cinema Club", "Tame Impala",
    "Modest Mouse", "The Libertines", "Florence + The Machine", "The Killers", "MGMT", "Bon Iver",
    "Mac DeMarco", "The 1975", "alt-J", "Beach House", "Glass Animals", "Phoebe Bridgers",
    "Mitski", "Neutral Milk Hotel", "Pixies", "The Smiths", "Wilco", "Spoon",
    "Cigarettes After Sex", "Wallows", "Clairo", "TV Girl", "The Garden", "Beabadoobee",
    "Big Thief", "Father John Misty", "Deerhunter", "Grizzly Bear", "Sufjan Stevens", "The Black Keys",
    "Portugal. The Man", "Franz Ferdinand", "Yeah Yeah Yeahs", "Dayglow", "Elliott Smith", "Fleet Foxes",
    "Death Cab for Cutie", "GROUPLOVE", "Joy Division", "Iron & Wine", "Foals", "St. Vincent",
    "The Shins", "Dr. Dog", "Metric", "Manchester Orchestra", "Car Seat Headrest", "Goth Babe"
  ],
  // https://everynoise.com/engenremap-alternativerock.html
  "alternative": [
    "Nirvana", "Pearl Jam", "Soundgarden", "The Smashing Pumpkins", "Stone Temple Pilots", "Alice in Chains",
    "Faith No More", "Rage Against the Machine", "Pixies", "Sonic Youth", "Radiohead", "Beck",
    "Red Hot Chili Peppers", "Jane's Addiction", "The Cure", "R.E.M.", "Blur", "Oasis",
    "Gorillaz", "Linkin Park", "Depeche Mode", "Nine Inch Nails", "The White Stripes", "Green Day",
    "Foo Fighters", "Weezer", "Muse", "Björk", "PJ Harvey", "Violent Femmes",
    "The Killers", "Coldplay", "Arctic Monkeys", "The Strokes", "Imagine Dragons", "Twenty One Pilots",
    "Paramore", "My Chemical Romance", "No Doubt", "Panic! At The Disco", "The Black Keys", "Queens of the Stone Age",
    "MGMT", "Jimi Hendrix", "Talking Heads", "The Clash", "Beastie Boys", "Incubus",
    "Jimmy Eat World", "Audioslave", "Ramones", "Franz Ferdinand", "Arcade Fire", "Yeah Yeah Yeahs",
    "New Order", "Placebo", "Elliott Smith", "Cocteau Twins", "Interpol", "Modest Mouse"
  ],
  // https://everynoise.com/engenremap-country.html
  "country": [
    "Johnny Cash", "Willie Nelson", "Dolly Parton", "Hank Williams", "George Strait", "Waylon Jennings",
    "Merle Haggard", "Patsy Cline", "Buck Owens", "Loretta Lynn", "Garth Brooks", "Kenny Rogers",
    "Alan Jackson", "Reba McEntire", "Tim McGraw", "Shania Twain", "Carrie Underwood", "Luke Combs",
    "Chris Stapleton", "Morgan Wallen", "Glen Campbell", "Charley Pride", "Tammy Wynette", "Conway Twitty",
    "George Jones", "Brooks & Dunn", "Miranda Lambert", "Blake Shelton", "Zac Brown Band", "Taylor Swift (Early)",
    "Kacey Musgraves", "Tyler Childers", "Sturgill Simpson", "Colter Wall", "Maren Morris", "Keith Urban",
    "Brad Paisley", "Jason Aldean", "Eric Church", "Kane Brown", "Luke Bryan", "Jon Pardi",
    "Thomas Rhett", "Florida Georgia Line", "Dan + Shay", "Kelsea Ballerini", "Kenny Chesney", "Lee Brice",
    "Old Dominion", "Sam Hunt", "Dylan Scott", "Toby Keith", "Rascal Flatts", "Darius Rucker",
    "Dierks Bentley", "Cole Swindell", "Dustin Lynch", "Lady A", "Brett Young", "Billy Currington"
  ],
  // https://everynoise.com/engenremap-classical.html
  "classical": [
    "Ludwig van Beethoven", "Wolfgang Amadeus Mozart", "Johan Sebastian Bach", "Pyotr Ilyich Tchaikovsky", "George Friedrich Handel", "Antonio Vivaldi",
    "Gioachino Rossini", "Giuseppe Verdi", "Richard Wagner", "Claude Debussy", "Johannes Brahms", "Franz Schubert",
    "Frederic Chopin", "Igor Stravinsky", "Gustav Mahler", "Maurice Ravel", "Sergei Rachmaninoff", "Giacomo Puccini",
    "Dmitri Shostakovich", "Felix Mendelssohn", "Antonin Dvorak", "Edward Elgar", "Erik Satie", "Bela Bartok",
    "Jean Sibelius", "Modest Mussorgsky", "Camille Saint-Saëns", "Franz Liszt", "Aaron Copland", "Leonard Bernstein",
    "Philip Glass", "Arvo Pärt", "John Adams", "Steve Reich", "Max Richter", "Ludovico Einaudi",
    "Hans Zimmer", "Gustav Holst", "Claudio Monteverdi", "Henry Purcell", "Johann Sebastian Bach", "London Symphony Orchestra",
    "Berliner Philharmoniker", "George Frideric Handel", "Edvard Grieg", "Daniel Barenboim", "Herbert von Karajan", "Wiener Philharmoniker",
    "Gabriel Fauré", "Georges Bizet", "Arcangelo Corelli", "Academy of St. Martin in the Fields", "Itzhak Perlman", "Léo Delibes",
    "Alexander Scriabin", "Carl Philipp Emanuel Bach", "Glenn Gould", "Johann Pachelbel", "Claudio Abbado", "Sergei Prokofiev"
  ],
  // https://everynoise.com/engenremap-metal.html
  "metal": [
    "Black Sabbath", "Iron Maiden", "Judas Priest", "Slayer", "Pantera", "Lamb of God",
    "Gojira", "Opeth", "Meshuggah", "Korn", "Metallica", "Megadeth",
    "Anthrax", "Motorhead", "Slipknot", "System of a Down", "Tool", "Avenged Sevenfold",
    "Mastodon", "Sepultura", "Death", "Cannibal Corpse", "Nightwish", "Helloween",
    "Dream Theater", "Dio", "Ozzy Osbourne", "Rammstein", "In Flames", "Machine Head",
    "Ghost", "Architects", "Bring Me The Horizon", "Sleep Token", "Jinjer", "Behemoth",
    "Deftones", "Alice in Chains", "Disturbed", "Five Finger Death Punch", "Mötley Crüe", "Deep Purple",
    "Bad Wolves", "Alice Cooper", "Whitesnake", "Skid Row", "Thin Lizzy", "Type O Negative",
    "Twisted Sister", "Trivium", "Amon Amarth", "Rainbow", "Testament", "DragonForce",
    "Danzig", "Black Label Society", "Quiet Riot", "Arch Enemy", "Manowar", "Children Of Bodom"
  ],
  // https://everynoise.com/engenremap-folk.html
  "folk": [
    "Bob Dylan", "Joan Baez", "Joni Mitchell", "Leonard Cohen", "Paul Simon", "Woody Guthrie",
    "Peter, Paul and Mary", "The Lumineers", "Mumford & Sons", "Fleet Foxes", "Cat Stevens", "Simon & Garfunkel",
    "Nick Drake", "Tracy Chapman", "John Denver", "Donovan", "Gordon Lightfoot", "Phil Ochs",
    "The Byrds", "Iron & Wine", "Sufjan Stevens", "Laura Marling", "The Weavers", "Fairport Convention",
    "Judy Collins", "Arlo Guthrie", "The Dubliners", "The Chieftains", "Townes Van Zandt", "Bon Iver",
    "Hozier", "Gregory Alan Isakov", "The Tallest Man on Earth", "First Aid Kit", "Vashti Bunyan", "Bert Jansch",
    "Jackson C. Frank", "Tim Buckley", "Dave Van Ronk", "Jim Croce", "Van Morrison", "Yusuf / Cat Stevens",
    "The Mamas & The Papas", "James Taylor", "Brandi Carlile", "Buffalo Springfield", "Don McLean", "Carly Simon",
    "Carole King", "Linda Ronstadt", "Jackson Browne", "The Band", "Steve Earle", "Tom Waits",
    "Emmylou Harris", "Crosby, Stills & Nash", "Harry Nilsson", "John Prine", "Rodríguez", "The Lovin' Spoonful"
  ],
  // https://everynoise.com/engenremap-soul.html
  "soul": [
    "Aretha Franklin", "Sam Cooke", "Marvin Gaye", "Otis Redding", "Ray Charles", "Nina Simone",
    "Wilson Pickett", "Solomon Burke", "Mavis Staples", "Alicia Keys", "James Brown", "Bill Withers",
    "Al Green", "Curtis Mayfield", "Etta James", "Dusty Springfield", "Isaac Hayes", "The Temptations",
    "The Supremes", "Jackie Wilson", "Donny Hathaway", "Roberta Flack", "Ben E. King", "Bobby Womack",
    "Chaka Khan", "Amy Winehouse", "Erykah Badu", "Joss Stone", "Leon Bridges", "Stevie Wonder",
    "Michael Jackson", "George Michael", "Adele", "Solange", "Jazmine Sullivan", "Raphael Saadiq",
    "D'Angelo", "Maxwell", "Charles Bradley", "Earth, Wind & Fire", "Nat King Cole", "Ms. Lauryn Hill",
    "Louis Armstrong", "Ella Fitzgerald", "Tammi Terrell", "The Jackson 5", "Kool & The Gang", "Chuck Berry",
    "Billie Holiday", "Diana Ross", "Michael Kiwanuka", "Barry White", "KC & The Sunshine Band", "Commodores",
    "Four Tops", "Corinne Bailey Rae", "Luther Vandross", "Natalie Cole", "The Emotions", "The Isley Brothers"
  ],
  // https://everynoise.com/engenremap-disco.html
  "disco": [
    "Bee Gees", "Donna Summer", "KC and the Sunshine Band", "Gloria Gaynor", "Barry White", "Earth, Wind & Fire",
    "Sister Sledge", "The Trammps", "Village People", "Chic", "ABBA", "The Jacksons",
    "Diana Ross", "Boney M.", "Amii Stewart", "The Pointer Sisters", "Sylvester", "Anita Ward",
    "Lipps Inc.", "The Weather Girls", "Cheryl Lynn", "Grace Jones", "Loleatta Holloway", "Kool & The Gang",
    "Heatwave", "The Emotions", "Indeep", "Irene Cara", "Patrick Hernandez", "The Gap Band",
    "Silver Convention", "Odyssey", "Rose Royce", "The Hues Corporation", "Van McCoy", "Candi Staton",
    "The Ritchie Family", "Santa Esmeralda", "Tavares", "Giorgio Moroder", "Nile Rodgers", "Lionel Richie",
    "Olivia Newton-John", "KC & The Sunshine Band", "Commodores", "The Supremes", "Four Tops", "Natalie Cole",
    "Billy Ocean", "Roberta Flack", "Chaka Khan", "Rick James", "Dionne Warwick", "The Spinners",
    "The O'Jays", "Gladys Knight & The Pips", "Hot Chocolate", "Patrice Rushen", "Miami Sound Machine", "Andy Gibb"
  ],
  // https://everynoise.com/engenremap-funk.html
  "funk": [
    "James Brown", "Parliament-Funkadelic", "Earth, Wind & Fire", "Stevie Wonder", "Prince", "Zapp & Roger",
    "Roger Troutman", "Herbie Hancock", "Grandmaster Flash", "The Time", "Kool & The Gang", "The Meters",
    "Sly & The Family Stone", "Rick James", "The Isley Brothers", "George Clinton", "Bootsy Collins", "Betty Davis",
    "Ohio Players", "Wild Cherry", "Commodores", "The Brothers Johnson", "Average White Band", "Cameo",
    "Tower of Power", "Rufus", "Chaka Khan", "Slave", "Fatback Band", "Bar-Kays",
    "Vulfpeck", "Khruangbin", "The Fearless Flyers", "Cory Wong", "Lettuce", "Dumpstaphunk",
    "The Budos Band", "Sharon Jones & The Dap-Kings", "Galactic", "Orgone", "Bill Withers", "Al Green",
    "The Emotions", "The Spinners", "CHIC", "Donny Hathaway", "Curtis Mayfield", "The O'Jays",
    "Sister Sledge", "Gladys Knight & The Pips", "Charles Bradley", "War", "Patrice Rushen", "Bobby Womack",
    "Anita Baker", "DeBarge", "The Gap Band", "Mayer Hawthorne", "Harold Melvin & The Blue Notes", "Curtis Harding"
  ],
  // https://everynoise.com/engenremap-salsa.html
  "salsa": [
    "Celia Cruz", "Willie Colon", "Hector Lavoe", "Oscar D'Leon", "Ruben Blades", "Ismael Miranda",
    "Ray Barretto", "Tito Puente", "Eddie Santiago", "Joe Arroyo", "El Gran Combo de Puerto Rico", "La Sonora Ponceña",
    "Richie Ray & Bobby Cruz", "Cheo Feliciano", "Gilberto Santa Rosa", "Marc Anthony", "Victor Manuelle", "La India",
    "Fania All-Stars", "Roberto Roena", "Luis Enrique", "Frankie Ruiz", "Jerry Rivera", "Grupo Niche",
    "Orquesta Guayacan", "Papo Lucca", "Adalberto Santiago", "Andy Montanez", "Tito Nieves", "Maelo Ruiz",
    "Ismael Rivera", "Benny More", "Sonora Matancera", "Fruko y sus Tesos", "Bobby Valentin", "Tommy Olivencia",
    "Tony Vega", "Rey Ruiz", "Hansel y Raul", "Choco Orta", "Adolescent's Orquesta", "Yiyo Sarante",
    "Elvis Crespo", "ChiChi Peralta", "Willie Gonzalez", "Guayacán Orquesta", "Olga Tañón", "Dimension Latina",
    "Lalo Rodriguez", "Tito Rojas", "Proyecto Uno", "David Pabon", "Luisito Ayala Y La Puerto Rican Power", "La Sonora Matancera",
    "Mickey Taveras", "Los Titanes", "DLG", "Los Hermanos Rosario", "Antonio Cartagena", "The Latin Brothers"
  ],
  // https://everynoise.com/engenremap-vallenato.html
  "vallenato": [
    "Carlos Vives", "Diomedes Diaz", "Iván Calderón", "Jorge Celedon", "Felipe Pelaez", "Peter Manjarres",
    "Rafael Orozco", "Silvestre Dangond", "Los Diablitos", "Beto Villa", "Los Gigantes del Vallenato", "Los Inquietos del Vallenato",
    "Nelson Velasquez", "Jean Carlos Centeno", "Alfredo Gutierrez", "Alejo Duran", "Luis Enrique Martinez", "Pacho Rada",
    "Emiliano Zuleta", "Poncho Zuleta", "Ivan Villazon", "Beto Zabaleta", "Silvio Brito", "Miguel Morales",
    "Patricia Teheran", "Kaleth Morales", "Hebert Vargas", "Alex Manga", "Daniel Calderon", "Omar Geles",
    "Elder Dayan Diaz", "Mono Zabaleta", "Kvrass", "Luifer Cuello", "Adriana Lucia", "Gusi",
    "Lucas Dangond", "José Alfonso Chiche Maestre", "Mario Fuscaldo", "El Gran Martin Elias", "Rafael Escalona", "Binomio de Oro de América",
    "Los Chiches Vallenatos", "Juancho Rois", "Juancho De La Espriella", "La Combinación Vallenata", "Ivan Zuleta", "Diego Daza",
    "Luis Mateus", "Los Embajadores Vallenatos", "Farid Ortiz", "Otto Serge", "Churo Diaz", "Erick Escobar",
    "Los Betos", "Los Hermanos Zuleta", "Jorge Oñate", "Jesús Manuel", "Rafa Perez", "Jose Luis Carrascal"
  ],
  // https://everynoise.com/engenremap-bachata.html
  "bachata": [
    "Juan Luis Guerra", "Aventura", "Romeo Santos", "Antony Santos", "Xtreme", "Monchy & Alexandra",
    "Grupo Mania", "Hector Acosta", "Los Ilegales", "Prince Royce", "Raulin Rodriguez", "Luis Vargas",
    "Frank Reyes", "Zacarias Ferreira", "El Chaval de la Bachata", "Joe Veras", "Teodoro Reyes", "Leonardo Paniagua",
    "Blas Duran", "Yoskar Sarante", "Kiko Rodriguez", "Elvis Martinez", "Daniel Santacruz", "Vicente Garcia",
    "Leslie Grace", "Toby Love", "Luis Miguel del Amargue", "Henry Santos", "Alexandra", "Joan Soriano",
    "El Vinny", "Karlos Rose", "Pinto Picasso", "Luis Segura", "Jose Manuel Calderon", "Eladio Romero Santos",
    "Chicho Severino", "Andy Andy", "Cosby", "Bachata Heightz", "Juan Luis Guerra 4.40", "Anthony Santos",
    "Alex Bueno", "Grupo Extra", "Lirow", "Johnny Sky", "Daniel Simo", "Kewin Cosmos",
    "Mr. Don", "Joel Santos", "DJ Tony Pecino", "JR", "Mickey Then", "DJ Tronky",
    "Carlos y Alejandra", "Vikina", "Esme", "El Varon de la bachata", "Ralphy Dreamz", "Vinny Rivera"
  ],
  // https://everynoise.com/engenremap-cumbia.html
  "cumbia": [
    "Los Graduados", "Sonora Dinamita", "Guaco", "Grupo Bahia", "La Hipoteca", "Fulanito",
    "Grupo Gale", "El Binomio de Oro", "Los Palmeras", "Gilda", "Los Angeles Azules", "Margarita la Diosa de la Cumbia",
    "Pastor Lopez", "Rodolfo Aicardi", "Los Hispanos", "La Sonora de Margarita", "Grupo Canaveral", "Rafaga",
    "Amar Azul", "Damas Gratis", "Los Mirlos", "Juaneco y su Combo", "Aniceto Molina", "Lucho Bermudez",
    "Pacho Galán", "Totó la Momposina", "Ondatrópica", "Bomba Estéreo", "Chicha Libre", "Bareto",
    "Los Destellos", "La Delio Valdez", "Santaferia", "Chico Trujillo", "La Combo Tortuga", "Los Shapis",
    "Grupo Karicia", "Agua Marina", "Armonia 10", "Corazon Serrano", "La Sonora Dinamita", "Diomedes Diaz",
    "Lisandro Meza", "Chicos de Barrio", "Kumbia Kings", "Armando Hernandez", "Alci Acosta", "Los Corraleros De Majagual",
    "Billo's", "Los 50 De Joselito", "Alfredo Gutierrez", "Colacho Mendoza", "Afrosound", "Sonora Tropicana",
    "El Combo De Las Estrellas", "Pastor Lopez Y Su Combo", "Los Tupamaros", "Nelson Y Sus Estrellas", "Nelson Henriquez", "Los Dinamiteros de Colombia"
  ],
  // https://everynoise.com/engenremap-merengue.html
  "merengue": [
    "Juan Luis Guerra", "Oro Solido", "Sergio Vargas", "Los Ilegales", "Grupo Mania", "Eddy Herrera",
    "Fulanito", "Kinito Mendez", "Wilfrido Vargas", "Johnny Ventura", "Olga Tanon", "Elvis Crespo",
    "Milly Quezada", "Fernando Villalona", "Los Vecinos", "The New York Band", "Bandy2", "La Makina",
    "Rikarena", "Jossie Esteban", "Pochy y su Cocoband", "Cuco Valoy", "Bonny Cepeda", "Alex Bueno",
    "Miriam Cruz", "Manny Manuel", "Gabriel Pagan", "Omega", "Chichi Peralta", "Tono Rosario",
    "Papi Sanchez", "Magic Juan", "Proyecto Uno", "Sandy & Papo", "Julian Oro Duro", "Tito Kenton",
    "El Prodigio", "Krisspy", "Banda Real", "Limi-T 21", "Los Hermanos Rosario", "Los Toros Band",
    "Joseph Fonseca", "Ramón Orlando", "Mala Fe", "Raulin Rosendo", "Zafra Negra", "Rubby Pérez",
    "La Banda Gorda", "Las Chicas Del Can", "El Jeffrey", "Luis Segura", "Danny Rivera", "Benny Sadel",
    "Urbanda", "Geovanny Polanco", "Los Hijos Del Rey", "Amarfis y La Banda De Atakke", "Alex Matos", "Marino Perez"
  ],
  // https://everynoise.com/engenremap-tango.html
  "tango": [
    "Carlos Gardel", "Astor Piazzolla", "Julio Sosa", "Roberto Goyeneche", "Carlos Di Sarli", "Juan d'Arienzo",
    "Osvaldo Pugliese", "Leopoldo Federico", "Adriana Varela", "Anibal Troilo", "Francisco Canaro", "Edmundo Rivero",
    "Libertad Lamarque", "Tita Merello", "Enrique Santos Discepolo", "Homero Manzi", "Mariano Mores", "Nelly Omar",
    "Alberto Castillo", "Osvaldo Fresedo", "Miguel Caló", "Angel D'Agostino", "Lucio Demare", "Rodolfo Biagi",
    "Hugo del Carril", "Susana Rinaldi", "Rubén Juárez", "Gino Matteo", "Gotan Project", "Bajofondo",
    "Osvaldo Piro", "Horacio Salgán", "Nelly Vazquez", "Virginia Luque", "Jorge Falcon", "Guillermo Fernandez",
    "Ariel Ardit", "Lidia Borda", "Quinteto Real", "Sexteto Mayor", "Alfredo De Angelis", "Quadro Nuevo",
    "Romántica Milonguera", "Trio Hugo Diaz", "Ricardo Tanturi", "Francisco Lomuto", "Aníbal Troilo Y Su Orquesta Típica", "Carlos Di Sarli y su Orquesta Típica",
    "Melingo", "Solo Tango Orquesta", "Pedro Laurenz", "Juan D'Arienzo y su Orquesta Típica", "Carlos Libedinsky", "Orquesta Osvaldo Pugliese",
    "La Chicana", "Ángel Vargas", "Tango Bardo", "Edgardo Donato", "Trio Garufa", "Orquesta Típica Andariega"
  ],
  // https://everynoise.com/engenremap-grunge.html
  "grunge": [
    "Nirvana", "Pearl Jam", "Soundgarden", "Alice in Chains", "Stone Temple Pilots", "Mudhoney",
    "Screaming Trees", "Melvins", "Tad", "Green River", "Temple of the Dog", "Mother Love Bone",
    "Silverchair", "L7", "Hole", "Bush", "Local H", "The Gits",
    "Babes in Toyland", "Paw", "Skin Yard", "U-Men", "Malfunkshun", "7 Year Bitch",
    "Hammerbox", "Veruca Salt", "Candlebox", "Days of the New", "Love Battery", "Gruntruck",
    "Smile", "Blood Circus", "Coffin Break", "Willard", "The Thrown Ups", "Bundle of Hiss",
    "Dickless", "Mono Men", "Seaweed", "Superfuzz", "The Smashing Pumpkins", "Queens of the Stone Age",
    "Audioslave", "Eddie Vedder", "Live", "Blind Melon", "Collective Soul", "Chris Cornell",
    "The Presidents Of The United States Of America", "Primus", "Soul Asylum", "Marcy Playground", "Jane's Addiction", "Filter",
    "Velvet Revolver", "Helmet", "Kurt Cobain", "Kyuss", "Butthole Surfers", "Toadies"
  ],
  // https://everynoise.com/engenremap-ska.html
  "ska": [
    "The Specials", "Madness", "The Selecter", "Bad Manners", "Sublime", "Reel Big Fish",
    "Less Than Jake", "The Clash", "The Police", "No Doubt", "The Skatalites", "Prince Buster",
    "Desmond Dekker", "The Toasters", "The Slackers", "Save Ferris", "Goldfinger", "Operation Ivy",
    "The Mighty Mighty Bosstones", "Fishbone", "The Interrupters", "Streetlight Manifesto", "Tokyo Ska Paradise Orchestra", "Panteon Rococo",
    "Los Fabulosos Cadillacs", "Los Autenticos Decadentes", "La Maldita Vecindad", "Inspector", "Skank", "Hepcat",
    "The Pietasters", "Big D and the Kids Table", "Ska-P", "Desorden Publico", "Los Pericos", "The Aggrolites",
    "Busters", "Mephiskapheles", "Bad Brains", "English Beat", "Rancid", "Descendents",
    "The Wailers", "Toots & The Maytals", "Me First and the Gimme Gimmes", "MxPx", "The Bouncing Souls", "Lagwagon",
    "Face To Face", "Propagandhi", "Teenage Bottlerocket", "No Use For A Name", "Mad Caddies", "The Suicide Machines",
    "The Maytals", "Screeching Weasel", "Transplants", "Strung Out", "Authority Zero", "The Beat"
  ],
  // https://everynoise.com/engenremap-gospel.html
  "gospel": [
    "Mahalia Jackson", "Elvis Presley", "Yolanda Adams", "Kirk Franklin", "Shirley Caesar", "Al Green",
    "Sam Cooke", "Aretha Franklin", "Tye Tribbett", "CeCe Winans", "BeBe Winans", "Fred Hammond",
    "Marvin Sapp", "Donnie McClurkin", "Tamela Mann", "Andrae Crouch", "The Clark Sisters", "Hezekiah Walker",
    "Israel Houghton", "Smokie Norful", "Maverick City Music", "Tasha Cobbs Leonard", "Lecrae", "The Blind Boys of Alabama",
    "The Soul Stirrers", "The Jordanaires", "Thomas A. Dorsey", "Sandi Patty", "Amy Grant", "Casting Crowns",
    "Kim Burrell", "Byron Cage", "John P. Kee", "Deitrick Haddon", "Jonathan McReynolds", "Travis Greene",
    "Dante Bowe", "Kierra Sheard", "Mary Mary", "Israel & New Breed", "Koryn Hawthorne", "William McDowell",
    "Jekalyn Carr", "Todd Galberth", "Anita Wilson", "Todd Dulaney", "Anthony Brown & group therAPy", "Bri Babineaux",
    "William Murphy", "Bebe & Cece Winans", "James Fortune", "JJ Hairston", "Gods Property", "Forever Jones",
    "Brian Courtney Wilson", "Charles Jenkins & Fellowship Chicago", "Maurette Brown Clark", "Erica Campbell", "Zacardi Cortez", "Jessica Reedy"
  ],
  // https://everynoise.com/engenremap-bluegrass.html
  "bluegrass": [
    "Bill Monroe", "Earl Scruggs", "Lester Flatt", "The Stanley Brothers", "The Osborne Brothers", "Ricky Skaggs",
    "Tony Rice", "Norman Blake", "David Grisman", "Doc Watson", "Alison Krauss", "Bela Fleck",
    "Del McCoury", "John Hartford", "Old & In The Way", "The Dillards", "Chris Thile", "The Steeldrivers",
    "Billy Strings", "Molly Tuttle", "Rhiannon Giddens", "The Punch Brothers", "Trampled by Turtles", "Nickel Creek",
    "Seldom Scene", "J.D. Crowe", "Sam Bush", "Jerry Douglas", "Vassar Clements", "Clarence White",
    "Kentucky Colonels", "Peter Rowan", "Tim O'Brien", "Sierra Hull", "Bryan Sutton", "Noam Pikelny",
    "Stuart Duncan", "Balsam Range", "The Lonesome River Band", "Dailey & Vincent", "Sara Watkins", "The Del McCoury Band",
    "Ralph Stanley", "The Infamous Stringdusters", "Flatt & Scruggs", "Steep Canyon Rangers", "Dan Tyminski", "Rhonda Vincent",
    "Bill Monroe & His Blue Grass Boys", "The Broken Circle Breakdown Bluegrass Band", "Doyle Lawson & Quicksilver", "Tony Trischka", "Blue Highway", "Ronnie Bowman",
    "Tony Rice Unit", "Doc & Merle Watson", "The Louvin Brothers", "Hayseed Dixie", "Hot Rize", "Merle Travis"
  ],
  // https://everynoise.com/engenremap-house.html
  "house": [
    "Daft Punk", "Disclosure", "Eric Prydz", "Frankie Knuckles", "Marshall Jefferson", "Carl Cox",
    "Masters at Work", "Kerri Chandler", "Larry Heard", "Kevin Saunderson", "Derrick May", "Juan Atkins",
    "Todd Terry", "Honey Dijon", "Black Coffee", "Solomun", "The Blessed Madonna", "Jamie Jones",
    "Peggy Gou", "Kaytranada", "Moodymann", "Theo Parrish", "Armand Van Helden", "Green Velvet",
    "Roger Sanchez", "David Morales", "Pete Tong", "Bob Sinclar", "Claptone", "Fisher",
    "MK", "Defected", "CamelPhat", "Tchami", "Malaa", "Vintage Culture",
    "John Summit", "Purple Disco Machine", "Hot Since 82", "The Martinez Brothers", "Calvin Harris", "Tiësto",
    "Fred again..", "Jax Jones", "James Hype", "MNEK", "D.O.D", "Dom Dolla",
    "Oliver Heldens", "Duke Dumont", "Riton", "Sonny Fodera", "Chris Lake", "Martin Solveig",
    "Helsloot", "Gorgon City", "Disciples", "Nora En Pure", "Eli Brown", "LP Giobbi"
  ],
  // https://everynoise.com/engenremap-techno.html
  "techno": [
    "Richie Hawtin", "Adam Beyer", "Amelie Lens", "Charlotte de Witte", "Carl Cox", "Loco Dice",
    "Jeff Mills", "Robert Hood", "Surgeon", "Dave Clarke", "Juan Atkins", "Kevin Saunderson",
    "Derrick May", "Sven Vath", "Laurent Garnier", "Nina Kraviz", "Ben Klock", "Marcel Dettmann",
    "Chris Liebing", "Speedy J", "Dubfire", "Paul Kalkbrenner", "Ellen Allien", "Boris Brejcha",
    "Enrico Sangiuliano", "Nicole Moudaber", "Joseph Capriati", "Slam", "Underground Resistance", "The Belleville Three",
    "Oscar Mulero", "999999999", "I Hate Models", "Fjaak", "Tale of Us", "Maceo Plex",
    "Dixon", "Ame", "Kobosil", "Blawan", "Alan Fitzpatrick", "Bart Skils",
    "Death In Vegas", "808 State", "Matador", "The Dust Brothers", "John Tejada", "Kaiserdisco",
    "Octave One", "Seth Troxler", "Floorplan", "Kink", "Plastikman", "Larry Heard",
    "Marco Carola", "Carl Craig", "Josh Wink", "Radio Slave", "efdemin", "Drexciya"
  ],
  // https://everynoise.com/engenremap-soundtrack.html
  "soundtrack": [
    "Ludwig Goransson", "Daniel Blumberg", "Volker Bertelmann", "Hans Zimmer", "Jon Batiste", "Atticus Ross",
    "Trent Reznor", "Hildur Gudnadottir", "Alexandre Desplat", "Justin Hurwitz", "Ennio Morricone", "Steven Price",
    "Mychael Danna", "Ludovic Bource", "Michael Giacchino", "A.R. Rahman", "Dario Marianelli", "Gustavo Santaolalla",
    "Jan A.P. Kaczmarek", "Howard Shore", "Elliot Goldenthal", "Tan Dun", "John Corigliano", "Nicola Piovani",
    "James Horner", "Gabriel Yared", "Luis Bacalov", "John Williams", "Alan Menken", "John Barry",
    "Dave Grusin", "Ryuichi Sakamoto", "Herbie Hancock", "Maurice Jarre", "Bill Conti", "Vangelis",
    "Michael Gore", "Georges Delerue", "Giorgio Moroder", "Jerry Goldsmith", "Ramin Djawadi", "Bear McCreary",
    "Max Richter", "Nicholas Britell", "Jeff Russo", "Cristobal Tapia de Veer", "Murray Gold", "Siddhartha Khosla",
    "Blake Neely", "Jeff Beal", "Martin Phipps", "Kyle Dixon", "Michael Stein", "Carlos Rafael Rivera",
    "Mac Quayle", "Daniel Pemberton", "Lorne Balfe", "Isobel Waller-Bridge", "Labrinth", "Kris Bowers"
  ],
  // https://everynoise.com/engenremap-musicapopularcolombiana.html
  "popular": [
    "Dario Gomez", "Luis Alberto Posada", "El Charrito Negro", "Arelys Henao", "Jhonny Rivera", "Yeison Jimenez",
    "Jessi Uribe", "Luis Alfonso", "Paola Jara", "Alzate", "Francy", "Pipe Bueno",
    "Jhon Alex Castano", "Giovanny Ayala", "Luisito Munoz", "Fernando Burbano", "El Andariego", "Galy Galiano",
    "Las Hermanitas Calle", "Joaquin Guiller", "El Caballero Gaucho", "Los Relicarios", "Alexis Escobar", "Dario Dario",
    "Lady Yuliana", "Alan Ramirez", "Ciro Quinonez", "Gabriel Roman", "El Dueto Buritica", "Julio Jaramillo",
    "Pastor Lopez", "Rodolfo Aicardi", "Lisandro Meza", "Los Hispanos", "Alci Acosta", "Los Corraleros De Majagual",
    "Los 50 De Joselito", "Los Dotores De La Carranga", "Yelsid", "Sebastián Ayala", "Pipe Calderón", "Daniel Calderón",
    "Los Legendarios", "Pastor Lopez Y Su Combo", "Maycol Rosero", "Nelson Y Sus Estrellas", "Nelson Henriquez", "Hernan Gómez",
    "Hebert Vargas", "Marbelle", "Adriana Lucia", "Los Hermanos Medina", "El Chico Jaramillo", "Jimmy Gutierrez",
    "Anthony Zambrano", "Los Visconti", "Los Bacanes del Sur", "Juan Carlos Zarabanda", "Guillermo Buitrago", "Olimpo Cardenas"
  ],
  // https://everynoise.com/engenremap-ranchera.html
  "ranchera": [
    "Vicente Fernandez", "Pedro Infante", "Jorge Negrete", "Javier Solis", "Jose Alfredo Jimenez", "Antonio Aguilar",
    "Lola Beltran", "Lucha Villa", "Miguel Aceves Mejia", "Chavela Vargas", "Rocio Durcal", "Alejandro Fernandez",
    "Pepe Aguilar", "Amalia Mendoza", "Aida Cuevas", "Juan Gabriel", "Pedro Fernandez", "Cuco Sanchez",
    "Luis Aguilar", "Yolanda del Rio", "Chayito Valdez", "Cornelio Reyna", "Gerardo Reyes", "Francisco Charro Avitia",
    "Flor Silvestre", "Enriqueta Jimenez", "Tito Guizar", "David Zaiizar", "Demetrio Gonzalez", "Matilde Sanchez",
    "Maria de Lourdes", "Christian Nodal", "Angela Aguilar", "Lucero", "Ana Gabriel", "Paquita la del Barrio",
    "Guadalupe Pineda", "Irma Serrano", "Luis Miguel", "Mariachi Vargas de Tecalitlan", "Los Temerarios", "Joan Sebastian",
    "Los Ángeles Azules", "Los Tigres Del Norte", "José José", "Marco Antonio Solís", "Bronco", "Leo Dan",
    "Marisela", "Jenni Rivera", "Emmanuel", "Los Caminantes", "Camilo Sesto", "La Sonora Dinamita",
    "José Luis Perales", "Los Angeles De Charly", "Los Yonic's", "Diego Verdaguer", "Los Panchos", "Espinoza Paz"
  ],
  // https://everynoise.com/engenremap-norteno.html
  "norteña": [
    "Los Tigres del Norte", "Ramón Ayala y Sus Bravos del Norte", "Los Cadetes de Linares", "Los Invasores de Nuevo León", "Los Cardenales de Nuevo León", "Los Tucanes de Tijuana",
    "Los Huracanes del Norte", "Intocable", "Pesado", "Duelo", "Conjunto Primavera", "Los Relámpagos del Norte",
    "Carlos Y José", "Los Alegres de Terán", "Lalo Mora", "Cornelio Reyna", "Los Rieleros del Norte", "Calibre 50",
    "Los Dos Carnales", "El Fantasma", "Grupo Exterminador", "Uriel Henao", "Jimmy Gutiérrez", "Rey Fonseca",
    "Águilas del Norte", "Grupo Mezcal", "Jhon Jairo Perez", "Humberto Diaz", "Los Originales de San Juan", "Los Traileros del Norte",
    "Eliseo Robles", "Voz de Mando", "Gerardo Ortiz", "Alfredo Olivas", "Julion Alvarez y su Norteno Banda", "Los Inquietos del Norte",
    "Eden Munoz", "Luis R Conriquez", "Los Buitres de Culiacan Sinaloa", "Ariel Camacho y Los Plebes del Rancho", "Grupo Firme", "Grupo Marca Registrada",
    "Banda MS de Sergio Lizárraga", "Joan Sebastian", "La Arrolladora Banda El Limón De Rene Camacho", "Bronco", "La Adictiva", "Banda El Recodo",
    "Código FN", "Grupo Bryndis", "El Komander", "Chalino Sanchez", "Antonio Aguilar", "Marca MP",
    "Gerardo Coronel", "Lenin Ramírez", "T3R Elemento", "Valentín Elizalde", "Edicion Especial", "Grupo Arriesgado"
  ],
  // https://everynoise.com/engenremap-cumbiavillera.html
  "cumbia villera": [
    "Damas Gratis", "Pibes Chorros", "Yerba Brava", "Mala Fama", "Supermerk2", "Meta Guacha",
    "Flor de Piedra", "Los Gedes", "Altos Cumbieros", "Nestor en Bloque", "La Base", "El Original",
    "El Polaco", "La Repandilla", "La Liga", "Amar Azul", "Pala Ancha", "Guachin",
    "Eh Guacho", "El Empuje", "Los Pibes del Penal", "Me Dicen Fideo", "Repiola", "El Dipy",
    "El Pepo", "Jimmy y su Combo Negro", "Bajo Palabra", "Mala Gata", "Agrupacion Marilyn", "Los Chicos de la Via",
    "Rafaga", "Marka Akme", "Leo Mattioli", "Onda Sabanera", "Hernan y La Champion's Liga", "Los del Fuego",
    "Rodrigo", "La Nueva Luna", "Gilda", "Mario Luis", "Banda XXI", "Dalila",
    "Los Charros", "El Villano", "Sebastian Mendoza", "Roman El Original", "18 Kilates", "Jambao",
    "La Champions Liga", "Grupo Red", "Daniel Agostini", "Agapornis", "Los Cadiz", "La Banda De Lechuga",
    "La Kuppe", "Siete Lunas", "Sound De Barrio", "Angela Leiva", "Grupo Sombras", "Daniel Cardozo"
  ],
  // https://everynoise.com/engenremap-rockenespanol.html  https://everynoise.com/engenremap-latinrock.html
  "rock en espanol": [
    "Soda Stereo", "Heroes del Silencio", "Caifanes", "Cafe Tacvba", "Los Prisioneros", "Charly Garcia",
    "Luis Alberto Spinetta", "Enanitos Verdes", "Mana", "Aterciopelados", "La Ley", "Molotov",
    "Patricio Rey y sus Redonditos de Ricota", "Andres Calamaro", "Fito Paez", "Los Fabulosos Cadillacs", "Maldita Vecindad y los Hijos del Quinto Patio", "El Tri",
    "Radio Futura", "Zoe", "Los Tres", "Extremoduro", "El Cuarteto de Nos", "Babasónicos",
    "No Te Va Gustar", "Jaguares", "Nacha Pop", "Duncan Dhu", "Kraken", "Lucybell",
    "Mago de Oz", "Rata Blanca", "Doctor Krapula", "Miguel Rios", "Los Rodriguez", "Seru Giran",
    "Los Autenticos Decadentes", "Panteon Rococo", "La Vela Puerca", "M-Clan", "Loquillo y los Trogloditas", "El Ultimo de la Fila",
    "Kinky", "Hombres G", "Los Caligaris", "inspector", "Juanes", "Julieta Venegas",
    "Miranda!", "Natalia Lafourcade", "Gustavo Cerati", "Bomba Estéreo", "León Larregui", "Dread Mar I",
    "Bacilos", "Siddhartha", "PXNDX", "Jarabe De Palo", "Calle 13", "Enjambre"
  ],
  // https://everynoise.com/engenremap-latinpop.html  https://everynoise.com/engenremap-spanishpop.html  https://everynoise.com/engenremap-latinarenapop.html
  "pop latino": [
    "Shakira", "Luis Miguel", "Alejandro Sanz", "Enrique Iglesias", "Ricky Martin", "Chayanne",
    "Paulina Rubio", "Thalía", "Laura Pausini", "Julieta Venegas", "Reik", "Jesse & Joy",
    "Ha*Ash", "La Oreja de Van Gogh", "RBD", "Cristian Castro", "Camilo", "Sebastián Yatra",
    "Belinda", "Sin Bandera", "Alex Ubago", "Rosana", "Diego Torres", "Carlos Rivera",
    "Pablo Alborán", "Mecano", "Aleks Syntek", "Miranda!", "TINI", "Ricardo Arjona",
    "Kany García", "David Bisbal", "Luis Fonsi", "Juanes", "Franco De Vita", "Fey",
    "Gloria Trevi", "Danna Paola", "Paty Cantú", "Morat", "Aitana", "Lali",
    "Chenoa", "Amaral", "Natalia Lafourcade", "Jorge Drexler", "Ricardo Montaner", "Axel",
    "Alejandra Guzmán", "Camila", "Sasha Sokol", "José José", "Bacilos", "Noel Schajris",
    "Mónica Naranjo", "Yuridia", "Emmanuel", "Sandro", "Yuri", "Malú"
  ],
  // https://everynoise.com/engenremap-jpop.html
  "j-pop": [
    "YOASOBI", "Ado", "Mrs. GREEN APPLE", "King Gnu", "back number", "Kenshi Yonezu",
    "OFFICIAL HIGE DANDISM", "Vaundy", "RADWIMPS", "ONE OK ROCK", "ヨルシカ", "Yuuri",
    "Aimyon", "SEKAI NO OWARI", "Hikaru Utada", "SPITZ", "Macaroni Empitsu", "Aimer",
    "LiSA", "サザンオールスターズ", "Mr.Children", "HIRAIDAI", "Saucy Dog", "milet",
    "ZUTOMAYO", "B'z", "ARASHI", "Ryokuoushoku Shakai", "yama", "MY FIRST STORY",
    "Creep Hyp", "Novelbright", "Gen Hoshino", "Tani Yuuki", "MAN WITH A MISSION", "GReeeeN",
    "KANA-BOON", "Nogizaka46", "Shota Shimizu", "Sheena Ringo", "BUMP OF CHICKEN", "Lilas Ikuta",
    "Creepy Nuts", "Uru", "DREAMS COME TRUE", "NiziU", "SUDA MASAKI", "Ikimonogakari",
    "Kana Nishino", "UVERworld", "ASIAN KUNG-FU GENERATION", "WANIMA", "Namie Amuro", "SUPER BEAVER",
    "sumika", "Ayumi Hamasaki", "Sukima Switch", "aiko", "10-FEET", "PornoGraffitti"
  ],
  // https://everynoise.com/engenremap-folclorcolombiano.html  https://everynoise.com/engenremap-musicaandinacolombiana.html  https://everynoise.com/engenremap-folclorafrocolombiano.html
  "colombiano": [
    "Totó La Momposina", "Los Gaiteros de San Jacinto", "Petrona Martínez", "Lucho Bermúdez", "Pacho Galán", "Matilde Díaz",
    "Martina Camargo", "Magín Díaz", "Leonor González Mina", "Luis Carlos Meyer", "Alejo Durán", "Adolfo Pacheco",
    "Jorge Velosa", "Los Corraleros de Majagual", "Aniceto Molina", "Lisandro Meza", "Andrés Landero", "Carmelo Torres",
    "Wilson Choperena", "Garzón y Collazos", "Silva y Villalba", "Hermanos Martínez", "Jaime Llano González", "Guafa Trío",
    "Cholo Valderrama", "Arnulfo Briceño", "Luis Ariel Rey", "Trío Morales Pino", "Grupo Bahía", "Grupo Naidy",
    "Canalón de Timbiquí", "Son Palenque", "Sexteto Tabalá", "La Contundencia", "Herencia de Timbiquí", "Las Alegres Ambulancias",
    "Etelvina Maldonado", "Oriol Rangel", "Pacho Benavides", "Obdulio y Julián", "José A. Morales", "Los Gaiteros de Ovejas",
    "Pedro Nel Martínez", "Jaime Castro y los Filipichines", "Los Carrangueros de Ráquira", "Los Rolling Ruanas", "Los Fiesteros de Boyacá", "Jorge Ariza",
    "Semblanzas del Río Guapi", "Emilsen Pacheco", "Gualajo", "Hugo Candelario", "Grupo Socavón", "Los Alegres de Sucre",
    "Los Cumbiamberos de Pocabuy", "Conjunto Clásico del Chocó", "Los Pregoneros del Puerto", "Paito y los Gaiteros de Punta Brava", "Los Hermanos Zuleta", "Grupo Putumayo"
  ]
};

// Mapeo de géneros a IDs de Deezer (solo como referencia, no se usa)

// Mapeo de años a IDs de playlist en Deezer
export const yearPlaylistMap: Record<number, string> = {
  1960: '15049579303',
  1961: '15049606603',
  1962: '15049668783',
  1963: '15049679003',
  1964: '15049687403',
  1965: '15049696823',
  1966: '15049718563',
  1967: '15049759923',
  1968: '15049768383',
  1969: '15049775003',
  1970: '15049803363',
  1971: '15049809803',
  1972: '15049815683',
  1973: '15049841383',
  1974: '15049855563',
  1975: '15049869143',
  1976: '15049875503',
  1977: '15049880383',
  1978: '15049884343',
  1979: '15049891103',
  1980: '15049895483',
  1981: '15049903103',
  1982: '15049906043',
  1983: '15049911943',
  1984: '15049917983',
  1985: '15049920203',
  1986: '15049924143',
  1987: '15049927103',
  1988: '15049929763',
  1989: '15049934603',
  1990: '15049938383',
  1991: '15049941763',
  1992: '15049951783',
  1993: '15049961643',
  1994: '15049971043',
  1995: '15049979943',
  1996: '15049984763',
  1997: '15049993103',
  1998: '15050001563',
  1999: '15050005863',
  2000: '15050007963',
  2001: '15050016183',
  2002: '15050025763',
  2003: '15050033603',
  2004: '15050036983',
  2005: '15050045343',
  2006: '15050050903',
  2007: '15050057223',
  2008: '15050062083',
  2009: '15050067923',
  2010: '15050073343',
  2011: '15050080963',
  2012: '15050086563',
  2013: '15050095883',
  2014: '15050104103',
  2015: '15050110623',
  2016: '15050120903',
  2017: '15051230463',
  2018: '15051243643',
  2019: '15051259283',
  2020: '15051272523',
  2021: '15051288943',
  2022: '15051312323',
  2023: '15051331663',
  2024: '15051346563',
  2025: '15051365383',
};

const GENRE_TOP = 25;

// Aceptamos remasterizaciones de la grabación original. Las etiquetas de
// versiones se filtran sin descartar títulos como "Live Forever" o "Alive".
const variant = /(?:[([–—-]\s*)(?:[^()[\]]*?\s)?(?:remix|mix|live|en vivo|acoustic|unplugged|karaoke|instrumental|demo|cover|bootleg|sped up|slowed|nightcore|mashup|dub|rework|track by track)\b/i;

export async function genreTop(id: number, artist: string, offset=0): Promise<Song[]> {
  const {data} = await metadata(`${DEEZER_API}/artist/${id}/top`, {params:{limit:GENRE_TOP,index:offset}});
  const songs: Song[] = [];
  for (const [index, track] of data.data.slice(0, GENRE_TOP).entries()) {
    if (!track?.id || !track.title || !track.preview?.trim()) continue;
    if (!artistMatchesSelection(artist, track.artist?.name ?? '')) continue;
    if (excludedRecording(track) || !validVersion(track.title,track.album?.title,track.title_version) || variant.test(track.title) || /\b(?:remix|karaoke|bootleg)\b/i.test(track.title)) continue;
    songs.push({
      id:String(track.id), name:track.title, artist:track.artist.name,
      previewUrl:track.preview, albumId:track.album?.id, genrePosition:offset + index + 1,
      albumArt:track.album?.cover_big || track.album?.cover_medium || track.album?.cover || '',
      spotifyUrl:track.link || '', isrc:track.isrc, albumName:track.album?.title
    });
  }
  return songs;
}

// Un sorteo por artista. El orden del proveedor solo delimita el top.
export function genreNames(genre:string){
  const key=Object.keys(GENRE_ARTISTS).find(k=>clean(k)===clean(genre));
  return key?fisherYatesShuffle([...GENRE_ARTISTS[key]]):[];
}
export async function genreArtist(name:string){
  const result=await metadata(DEEZER_API+'/search/artist',{params:{q:name,limit:50}});
  return result.data.data.filter(a=>a.id && a.name && !excludedRecording(a) && clean(a.name)===clean(name))
    .sort((a,b)=>(b.nb_fan||0)-(a.nb_fan||0))[0] as {id:number;name:string}|undefined;
}
export async function searchByGenre(genre:string,limit=2000):Promise<Song[]>{
  const out:Song[]=[];
  for(const name of genreNames(genre)){
    const artist=await genreArtist(name);
    if(artist)out.push(...await genreTop(artist.id,artist.name));
    if(out.length>=limit)break;
  }
  return out.slice(0,limit);
}
async function playlistSongs(year: number, limit: number): Promise<Song[]> {
  const playlist = yearPlaylistMap[year];
  if (!playlist) return [];
  try {
    const response = await metadata(DEEZER_API + '/playlist/' + playlist + '/tracks', {params:{limit}});
    return response.data.data.filter(track => track.preview && track.title && track.artist?.name)
      .map(track => ({
        id: String(track.id), name: track.title, artist: track.artist.name, previewUrl: track.preview,
        albumArt: track.album?.cover_big || track.album?.cover_medium || track.album?.cover || '',
        spotifyUrl: track.link, isrc: track.isrc,
      }));
  } catch (error) {
    console.warn('[Deezer] Error al consultar lista', year, (error as Error).message);
    return [];
  }
}

// Las listas anuales del juego incluyen hasta treinta canciones.
export async function searchByYear(year: number, _limit: number = 30): Promise<Song[]> {
  return playlistSongs(year, Math.max(100,_limit));
}

export async function searchByDecade(startYear: number, endYear: number, limit: number = 50): Promise<Song[]> {
  const songs: Song[] = [];
  for (let first = startYear; first <= endYear; first += 3) {
    const years = Array.from({length: Math.min(3, endYear - first + 1)}, (_, i) => first + i);
    const lists = await Promise.all(years.map(year => playlistSongs(year, limit)));
    songs.push(...lists.flat());
  }
  return songs;
}

export async function getTopTracks(limit: number = 20): Promise<Song[]> {
  try {
    console.log('Getting top tracks from Deezer');
    
    // Obtener el chart global de Deezer
    const response = await metadata(`${DEEZER_API}/chart/0/tracks`, {
      params: { limit }
    });

    if (!response.data.data || response.data.data.length === 0) {
      console.log('No top tracks found');
      return [];
    }

    const tracks = response.data.data
      .filter((track: any) => track.preview)
      .map((track: any) => ({
        id: track.id.toString(),
        name: track.title,
        artist: track.artist.name,
        previewUrl: track.preview,
        albumArt: track.album?.cover_big || track.album?.cover_medium || track.album?.cover || '',
        spotifyUrl: track.link,
          isrc: track.isrc,
      }));

    console.log(`Found ${tracks.length} top tracks`);
    return tracks;
  } catch (error) {
    console.error('Error in getTopTracks:', error);
    return [];
  }
}

export async function getTopArtists(limit: number = 20): Promise<Array<{name: string; image: string}>> {
  const artistNames = [
    'Bruno Mars',
    'Bad Bunny',
    'The Weeknd',
    'Rihanna',
    'Taylor Swift',
    'Justin Bieber',
    'Lady Gaga',
    'Coldplay',
    'Billie Eilish',
    'Drake',
    'J Balvin',
    'Ariana Grande',
    'Ed Sheeran',
    'David Guetta',
    'Shakira',
    'Kendrick Lamar',
    'Maroon 5',
    'Eminem',
    'SZA',
    'Calvin Harris'
  ];

  try {
    // Buscar imagen para cada artista en Deezer
    const artists = await Promise.all(
      artistNames.slice(0, limit).map(async (name) => {
        try {
          const response = await metadata(`${DEEZER_API}/search/artist`, {
            params: { q: name, limit: 1 }
          });
          
          if (response.data.data && response.data.data.length > 0) {
            const artist = response.data.data[0];
            return {
              name: name,
              image: artist.picture_medium || artist.picture || artist.picture_small || ''
            };
          }
        } catch (err) {
          // Ignorar errores individuales y devolver sin imagen
        }
        
        return { name: name, image: '' };
      })
    );

    return artists;
  } catch (error) {
    console.error('Error getting top artists:', error);
    return defaultTopArtists().slice(0, limit);
  }
}

function defaultTopArtists(): Array<{name: string; image: string}> {
  return [
    { name: 'Bruno Mars', image: '' },
    { name: 'Bad Bunny', image: '' },
    { name: 'The Weeknd', image: '' },
    { name: 'Rihanna', image: '' },
    { name: 'Taylor Swift', image: '' },
    { name: 'Justin Bieber', image: '' },
    { name: 'Lady Gaga', image: '' },
    { name: 'Coldplay', image: '' },
    { name: 'Billie Eilish', image: '' },
    { name: 'Drake', image: '' },
    { name: 'J Balvin', image: '' },
    { name: 'Ariana Grande', image: '' },
    { name: 'Ed Sheeran', image: '' },
    { name: 'David Guetta', image: '' },
    { name: 'Shakira', image: '' },
    { name: 'Kendrick Lamar', image: '' },
    { name: 'Maroon 5', image: '' },
    { name: 'Eminem', image: '' },
    { name: 'SZA', image: '' },
    { name: 'Calvin Harris', image: '' }
  ];
}

export async function searchArtists(query: string, limit: number = 10): Promise<Array<{name: string; image: string}>> {
  if (!query || query.length < 2) return [];
  
  try {
    const response = await metadata(`${DEEZER_API}/search/artist`, {
      params: { q: query, limit }
    });

    if (!response.data.data || response.data.data.length === 0) {
      return [];
    }

    return response.data.data.filter((artist:any)=>!excludedRecording(artist)).map((artist: any) => ({
      name: artist.name,
      image: artist.picture_medium || artist.picture || artist.picture_small || ''
    }));
  } catch (error) {
    console.error('Error searching artists:', error);
    return [];
  }
}

const genreOptions = [...new Set(['colombiano','rock','rock en español','pop','pop latino','k-pop','j-pop',
  ...Object.keys(GENRE_ARTISTS).filter(g=>g!=='rock en espanol')])];

export async function getTopGenres(limit: number = 20): Promise<string[]> {
  return genreOptions.slice(0,limit);
}

export async function searchGenres(query: string): Promise<string[]> {
  const key=clean(query??'').replaceAll(' ','');
  if(!key)return getTopGenres(30);
  return genreOptions.filter(g=>clean(g).replaceAll(' ','').includes(key));
}

// Perfil para Versus. No pide pistas adicionales.
export async function artistProfile(name: string) {
  const response = await metadata(DEEZER_API + '/search/artist', { params: { q: name, limit: 50 } });
  const hit = response.data.data.find(row => row.name?.toLowerCase() === name.trim().toLowerCase());
  if (!hit) return;
  return { id: Number.isSafeInteger(hit.id) ? hit.id : undefined, image: hit.picture_big || hit.picture_medium || '' };
}

// Consultar álbumes, EP y sencillos en cada partida.
export async function albumMilestones(id: number, name: string) {
  const response = await axios.get(DEEZER_API + '/artist/' + id + '/albums', {params:{limit:100},timeout:6000});
  if(!Array.isArray(response.data?.data)) return [];
  const today = new Date().toISOString().slice(0,10);
  const kinds=new Map([['album','el álbum'],['ep','el EP'],['single','el sencillo']]);
  const albums = response.data.data.filter((row:any) =>
    kinds.has(row.record_type) && Number.isSafeInteger(row.id) && row.id > 0 &&
    typeof row.title === 'string' && row.title.trim() && !/deluxe|remaster|anniversary|karaoke/i.test(row.title) &&
    /^(19|20)\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(row.release_date) &&
    row.release_date <= today && (!row.artist?.id || row.artist.id === id));
  const facts:Fact[] = albums.map((row:any) => ({
    fact: 'En ' + row.release_date.slice(0,4) + ', ' + name + ' lanzó ' + kinds.get(row.record_type) + ' «' + row.title + '».',
    eventKey:releaseKey(name,row.title,row.release_date.slice(0,4),row.record_type),
    source: 'https://www.deezer.com/album/' + row.id
  })).filter((item:{fact:string}) => item.fact.length <= 115);
  const full=albums.filter((row:any)=>row.record_type!=='single');
  const sample=fisherYatesShuffle<{id:number}>(full.length?full:albums).slice(0,2);
  const details=await Promise.all(sample.map(async row=>{
    try {
      const {data}=await axios.get(DEEZER_API+'/album/'+row.id,{timeout:3500,maxContentLength:1500000});
      return albumDetails(data,id,row.id);
    } catch { return []; }
  }));
  return [...facts,...details.flat()];
}

// Usar solo ediciones completas para comparar canciones dentro del disco.
export function albumDetails(album:any,artistId:number,albumId:number):Fact[] {
  if(album?.id!==albumId || album.artist?.id!==artistId || !album.title?.trim?.()) return [];
  const source='https://www.deezer.com/album/'+albumId;
  const title='«'+album.title+'»';
  const facts:Fact[]=[];
  const add=(category:string,fact:string)=>{
    if(fact.length<=115) facts.push({category,fact,source});
  };
  if(typeof album.label==='string' && album.label.trim()) add('labels',title+' se publicó con el sello '+album.label.trim()+'.');
  const tracks=album.tracks?.data;
  if(!Array.isArray(tracks) || tracks.length!==album.nb_tracks || tracks.length<2 || album.tracks.next ||
    !tracks.every(track=>typeof track?.title==='string' && track.title.trim() && Number.isInteger(track.duration) && track.duration>0)) return facts;
  const time=(seconds:number)=>Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
  const total=tracks.reduce((sum,track)=>sum+track.duration,0);
  add('album',title+' reúne '+tracks.length+' pistas que suman '+Math.floor(total/60)+' min y '+total%60+' s.');
  add('sequence','«'+tracks[0].title+'» abre '+title+' y «'+tracks.at(-1).title+'» lo cierra.');
  const sorted=[...tracks].sort((a,b)=>a.duration-b.duration);
  const short=sorted[0], long=sorted.at(-1);
  if(long.duration>sorted.at(-2).duration) add('duration','La pista más larga de '+title+' es «'+long.title+'» ('+time(long.duration)+').');
  if(short.duration<sorted[1].duration) add('duration','La pista más corta de '+title+' es «'+short.title+'» ('+time(short.duration)+').');
  return facts;
}
