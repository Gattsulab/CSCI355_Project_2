require('dotenv').config();
console.log('DATABASE_URL set:', !!process.env.DATABASE_URL);
console.log('starts with:', process.env.DATABASE_URL ? process.env.DATABASE_URL.slice(0, 20) : '(nothing)');
console.log('GEMINI_API_KEY set:', !!process.env.GEMINI_API_KEY);
console.log('SESSION_SECRET set:', !!process.env.SESSION_SECRET);
