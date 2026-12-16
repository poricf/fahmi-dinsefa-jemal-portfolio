import { BlogPost } from './types';

// Bodies live as plain markdown in content/blog/ so they need no escaping;
// Vite inlines them into the bundle at build time.
import part3 from './content/blog/learning-rust-part-3.md?raw';
import part4 from './content/blog/learning-rust-part-4.md?raw';
import part5 from './content/blog/learning-rust-part-5.md?raw';
import part6 from './content/blog/learning-rust-part-6.md?raw';
import part7 from './content/blog/learning-rust-part-7.md?raw';
import part8 from './content/blog/learning-rust-part-8.md?raw';
import part9 from './content/blog/learning-rust-part-9.md?raw';
import part10 from './content/blog/learning-rust-part-10.md?raw';

type SeriesEntry = Omit<BlogPost, 'category' | 'likes' | 'prevPost' | 'nextPost'>;

// Oldest first. Parts 0–2 are defined in data.ts.
const entries: SeriesEntry[] = [
  {
    id: 'learning-rust-part-3',
    title: 'Learning Rust: Part 3 - Structs, Enums & Pattern Matching',
    date: 'Apr 10, 2025',
    readTime: '6 min',
    tags: ['Rust', 'Enums', 'Pattern Matching'],
    summary: "Structs felt familiar. Enums didn't: in Rust they carry data, match makes you handle every case, and null is gone entirely.",
    content: part3,
  },
  {
    id: 'learning-rust-part-4',
    title: 'Learning Rust: Part 4 - Errors Without Exceptions',
    date: 'May 22, 2025',
    readTime: '5 min',
    tags: ['Rust', 'Error Handling', 'Result'],
    summary: 'No try/catch. Rust puts failure in the return type with Result, and the ? operator keeps it readable.',
    content: part4,
  },
  {
    id: 'learning-rust-part-5',
    title: 'Learning Rust: Part 5 - Strings, Vectors & HashMaps',
    date: 'Jul 3, 2025',
    readTime: '5 min',
    tags: ['Rust', 'Strings', 'Collections'],
    summary: "Why Rust has two string types, why s[0] doesn't compile (Amharic helps explain it), and the collections I use every day.",
    content: part5,
  },
  {
    id: 'learning-rust-part-6',
    title: 'Learning Rust: Part 6 - Traits & Generics',
    date: 'Aug 14, 2025',
    readTime: '6 min',
    tags: ['Rust', 'Traits', 'Generics'],
    summary: 'No classes, no inheritance. Traits and generics share behaviour between types, and the generic code costs nothing at runtime.',
    content: part6,
  },
  {
    id: 'learning-rust-part-7',
    title: "Learning Rust: Part 7 - Lifetimes, Demystified",
    date: 'Sep 25, 2025',
    readTime: '6 min',
    tags: ['Rust', 'Lifetimes', 'Borrowing'],
    summary: "The 'a that made me close my laptop. Lifetimes don't make anything live longer: they describe how long a borrow is valid.",
    content: part7,
  },
  {
    id: 'learning-rust-part-8',
    title: 'Learning Rust: Part 8 - Closures & Iterators',
    date: 'Nov 6, 2025',
    readTime: '6 min',
    tags: ['Rust', 'Closures', 'Iterators'],
    summary: 'The week Rust started feeling like Python: closures, lazy iterator chains, and why they compile to a plain loop.',
    content: part8,
  },
  {
    id: 'learning-rust-part-9',
    title: 'Learning Rust: Part 9 - Fearless Concurrency',
    date: 'Dec 11, 2025',
    readTime: '6 min',
    tags: ['Rust', 'Concurrency', 'Threads'],
    summary: 'Threads, channels, Arc and Mutex. How ownership turns data races into compile errors, and what it still lets through.',
    content: part9,
  },
  {
    id: 'learning-rust-part-10',
    title: 'Learning Rust: Part 10 - Building Something Real',
    date: 'Jan 22, 2026',
    readTime: '8 min',
    tags: ['Rust', 'Cargo', 'Projects'],
    summary: 'The end of the series: Cargo, modules and tests, building AxumPress, and what I would tell myself back at Part 0.',
    content: part10,
  },
];

const PART_2 = { id: 'learning-rust-part-2', title: 'Learning Rust: Part 2 - The Borrow Checker Wars' };

export const rustSeriesPosts: BlogPost[] = entries
  .map((entry, i) => ({
    ...entry,
    category: 'Rust',
    likes: 0,
    prevPost: i === 0 ? PART_2 : { id: entries[i - 1].id, title: entries[i - 1].title },
    nextPost: entries[i + 1] ? { id: entries[i + 1].id, title: entries[i + 1].title } : undefined,
  }))
  .reverse(); // newest first, matching data.ts

