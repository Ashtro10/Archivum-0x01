// CLU 2 latency round 6: which mode everyday requests go to. Conversation Mode (short, tool-free) for talk, advice,
// diary lines, memory and recall, and lookups the app researches first; the full agent for anything that needs a tool
// (files, the screen, apps, reminders, the web, drawings, agents, settings, connections). A request sent the wrong way
// either loses the tools it needs or pays for the full prompt (a minute on a CPU). Run: npm test
import assert from 'node:assert/strict';
import { modeFor } from '../convo.mjs';
import { checkPlan } from '../factcheck.mjs';
const C = 'conversation', T = 'thinking';
const set = [
 ['Hi CLU!', C], ['Good morning', C], ['How are you doing today?', C], ['Thanks, that helped a lot', C], ['lol that is funny', C],
 ['Diary entry: today I finished the voice work and I feel good about it.', C], ['Remember that my sister is called Priya.', C], ['My favourite colour is teal, remember that', C],
 ['What do you remember about me?', C], ['What did you tell me the capital of Japan was?', C], ['What did we talk about last time?', C],
 ['Tell me a joke', C], ['I feel a bit tired today', C], ['What do you think about remote work?', C], ['Explain quantum entanglement simply', C],
 ['Why is the sky blue?', C], ['Give me three ideas for a birthday gift for my dad', C], ['How should I prepare for a job interview?', C], ['What is the capital of Japan?', C],
 ['Who wrote Hamlet?', C], ['Write a short poem about the sea', C], ['Can you help me think through a decision?', C], ['Should I learn Rust or Go first?', C],
 ['What is 17 times 23?', C], ['Remind me at 5pm to call mum', T], ['Set a timer for 10 minutes', T], ['Open Spotify', T], ['What is on my screen?', T],
 ['Find calc.js in my project folder', T], ['In calc.js, find the function named multiply. Which line does it start on?', T], ['Fix the bug in my script', T],
 ['Search the web for the latest Node.js version', T], ['What is the weather today?', T], ['Research the best laptops of 2026 and compare them', T], ['Draw a diagram of the water cycle', T],
 ['Send an agent to summarise these PDFs', T], ['Every Monday, check the news for AI and tell me', T], ['Turn off the voice', T], ['Delete the fact about my sister', T],
 ['Read the file notes.txt and summarise it', T], ['Make a chart of my monthly spending', T], ['Click the blue button', T], ['Install the Python extension', T],
 ['Plan my week step by step', T], ['Connect my Notion account', T], ['What is the price of bitcoin right now?', T], ['Email Sarah that I am late', T],
];
const wrong = set.filter(([q, want]) => modeFor(q, { lookup: !!checkPlan(q, '') }).mode !== want);
assert.deepEqual(wrong, [], `sent the wrong way: ${JSON.stringify(wrong)}`);
console.log(`  ok ${set.length} everyday requests, each to the right mode`);
console.log('classify tests: passed');
