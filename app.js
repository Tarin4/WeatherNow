/* =====================================================
   WeatherNow — app.js
   
   ===================================================== */

'use strict';

// ── CONSTANTS ──────────────────────────────────────────────────────────────
const GEO_API     = 'https://geocoding-api.open-meteo.com/v1/search';
const WEATHER_API = 'https://api.open-meteo.com/v1/forecast';
const TIME_API    = 'https://worldtimeapi.org/api/timezone';

const MAX_RECENT  = 5;     // Bonus: max recent search history entries
const DEBOUNCE_MS = 500;   // Task 18: debounce delay in milliseconds
const TIMEOUT_MS  = 10000; // Task 19: AbortController timeout

// ── WEATHER CODE LOOKUP TABLE ─────────────────────────────────────────────
// Maps WMO weathercode integers to human-readable labels and emoji icons
const WMO_CODES = {
  0:  { label: 'Clear Sky',                emoji: '☀️'  },
  1:  { label: 'Mainly Clear',             emoji: '🌤️'  },
  2:  { label: 'Partly Cloudy',            emoji: '⛅'   },
  3:  { label: 'Overcast',                 emoji: '☁️'  },
  45: { label: 'Foggy',                    emoji: '🌫️' },
  48: { label: 'Icy Fog',                  emoji: '🌫️' },
  51: { label: 'Light Drizzle',            emoji: '🌦️' },
  53: { label: 'Moderate Drizzle',         emoji: '🌦️' },
  55: { label: 'Dense Drizzle',            emoji: '🌧️' },
  61: { label: 'Slight Rain',              emoji: '🌧️' },
  63: { label: 'Moderate Rain',            emoji: '🌧️' },
  65: { label: 'Heavy Rain',               emoji: '🌧️' },
  71: { label: 'Slight Snow',              emoji: '🌨️' },
  73: { label: 'Moderate Snow',            emoji: '❄️'  },
  75: { label: 'Heavy Snow',               emoji: '❄️'  },
  77: { label: 'Snow Grains',              emoji: '🌨️' },
  80: { label: 'Slight Rain Showers',      emoji: '🌦️' },
  81: { label: 'Moderate Showers',         emoji: '🌦️' },
  82: { label: 'Violent Showers',          emoji: '⛈️'  },
  85: { label: 'Slight Snow Showers',      emoji: '🌨️' },
  86: { label: 'Heavy Snow Showers',       emoji: '❄️'  },
  95: { label: 'Thunderstorm',             emoji: '⛈️'  },
  96: { label: 'Thunderstorm + Hail',      emoji: '🌩️' },
  99: { label: 'Thunderstorm + Heavy Hail',emoji: '🌩️' },
};

// ── STATE ─────────────────────────────────────────────────────────────────
let currentUnit     = 'C';   // 'C' or 'F' — Bonus: unit toggle state
let lastWeatherData = null;   // cached last result for unit switching
let lastSearchCity  = '';     // used by the retry button
let debounceTimer   = null;   // holds the setTimeout ID for debounce

// ── UTILITY FUNCTIONS ─────────────────────────────────────────────────────

/** Convert Celsius to Fahrenheit (rounded) */
function celsiusToFahrenheit(c) {
  return Math.round(c * 9 / 5 + 32);
}

/**
 * Format a temperature value according to the current unit preference.
 * No new API call needed — conversion is done in JS (Bonus requirement).
 */
function displayTemp(celsius) {
  if (currentUnit === 'F') return `${celsiusToFahrenheit(celsius)}°F`;
  return `${Math.round(celsius)}°C`;
}

/**
 * Look up a WMO weather code and return { label, emoji }.
 * Falls back to a generic entry if the code is unrecognised.
 */
function wmoInfo(code) {
  return WMO_CODES[code] || { label: 'Unknown Conditions', emoji: '🌡️' };
}

/** Given an ISO date string (e.g. '2024-07-15'), return the 3-letter day name. */
function dayName(isoDate) {
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return days[new Date(isoDate).getDay()];
}

// ── RECENT SEARCHES — localStorage (Bonus) ────────────────────────────────

/** Read the recent city list from localStorage. */
function getRecent() {
  try {
    return JSON.parse(localStorage.getItem('wn_recent') || '[]');
  } catch {
    return [];
  }
}

/** Prepend a city to the recent list and persist it. */
function saveRecent(city) {
  let list = getRecent().filter(c => c.toLowerCase() !== city.toLowerCase());
  list.unshift(city);
  if (list.length > MAX_RECENT) list = list.slice(0, MAX_RECENT);
  try { localStorage.setItem('wn_recent', JSON.stringify(list)); }
  catch { /* storage not available */ }
  renderChips();
}

/** Render clickable city chips below the search bar. */
function renderChips() {
  const container = document.getElementById('recent-chips');
  container.innerHTML = '';
  getRecent().forEach(city => {
    const btn = document.createElement('button');
    btn.className   = 'chip';
    btn.textContent = city;
    btn.addEventListener('click', () => fetchWeather(city));
    container.appendChild(btn);
  });
}

// ── SKELETON HELPERS ──────────────────────────────────────────────────────

/** Add skeleton class to all data elements while loading. */
function showSkeletons() {
  ['city-name', 'weather-desc', 'humidity', 'wind', 'local-time', 'temperature', 'weather-emoji']
    .forEach(id => document.getElementById(id).classList.add('skeleton'));
  renderForecastSkeletons();
}

/** Remove skeleton class from all elements once data is ready. */
function removeSkeletons() {
  document.querySelectorAll('.skeleton').forEach(el => el.classList.remove('skeleton'));
}

/** Build 7 placeholder forecast cards with shimmer effect. */
function renderForecastSkeletons() {
  const row = document.getElementById('forecast-row');
  row.innerHTML = '';
  for (let i = 0; i < 7; i++) {
    row.innerHTML += `
      <div class="forecast-card">
        <div class="fc-day skeleton sk-line" style="height:10px;width:70%;margin:0 auto 8px;"></div>
        <div class="fc-emoji skeleton sk-circle" style="width:36px;height:36px;"></div>
        <div class="fc-high skeleton sk-line" style="height:14px;width:60%;margin:6px auto 4px;"></div>
        <div class="fc-low  skeleton sk-line" style="height:11px;width:50%;margin:0 auto;"></div>
      </div>`;
  }
}

// ── ERROR / VALIDATION UI ─────────────────────────────────────────────────

/** Show the validation warning for invalid input. */
function showValidation(msg) {
  const el = document.getElementById('validation-msg');
  el.textContent = '⚠ ' + msg;
  el.style.display = 'block';
  setTimeout(() => { el.style.display = 'none'; }, 4000);
}

/** Show the error banner with a retry button. */
function showError(msg) {
  const banner = document.getElementById('error-banner');
  document.getElementById('error-text').textContent = msg;
  banner.style.display = 'flex';
}

/** Hide the error banner. */
function hideError() {
  document.getElementById('error-banner').style.display = 'none';
}

// ── POPULATE UI ───────────────────────────────────────────────────────────

/** Write live weather data into the current-weather card. */
function populateCurrentWeather(data) {
  const info = wmoInfo(data.code);
  document.getElementById('city-name').textContent     = `${data.city}, ${data.country}`;
  document.getElementById('weather-desc').textContent  = info.label;
  document.getElementById('temperature').textContent   = displayTemp(data.temp);
  document.getElementById('weather-emoji').textContent = info.emoji;
  document.getElementById('humidity').textContent      = `${data.humidity}%`;
  document.getElementById('wind').textContent          = `${data.wind} km/h`;
}

/** Render all 7 forecast cards from the daily object returned by Open-Meteo. */
function populateForecast(daily) {
  const row = document.getElementById('forecast-row');
  row.innerHTML = '';
  for (let i = 0; i < 7; i++) {
    const info = wmoInfo(daily.weathercode[i]);
    const card = document.createElement('div');
    card.className = 'forecast-card';
    card.innerHTML = `
      <div class="fc-day">${dayName(daily.time[i])}</div>
      <span class="fc-emoji">${info.emoji}</span>
      <div class="fc-high">${displayTemp(daily.temperature_2m_max[i])}</div>
      <div class="fc-low">${displayTemp(daily.temperature_2m_min[i])}</div>`;
    row.appendChild(card);
  }
}

/**
 * Re-render temperature values without a new API call.
 * Called when the user toggles between °C and °F (Bonus).
 */
function updateUnits() {
  if (!lastWeatherData) return;
  document.getElementById('temperature').textContent = displayTemp(lastWeatherData.temp);
  populateForecast(lastWeatherData.daily);
}

// ── TASK 3: jQuery AJAX — WorldTimeAPI ───────────────────────────────────

/**
 * Fetch local time for the searched city using jQuery's $.getJSON().
 * Uses .done() / .fail() / .always() chaining (no inline callbacks).
 * Falls back to the browser's local time if the timezone lookup fails.
 *
 * @param {string} timezone - IANA timezone string, e.g. "Asia/Tokyo"
 */
function fetchLocalTime(timezone) {
  const url = `${TIME_API}/${encodeURIComponent(timezone)}`;

  $.getJSON(url)
    .done(data => {
      const dt      = new Date(data.datetime);
      const timeStr = dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true });
      document.getElementById('local-time').textContent = timeStr;
    })
    .fail(() => {
      // Task 13: fallback to browser local time if timezone not available
      const fallback = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true });
      document.getElementById('local-time').textContent = `${fallback} (local)`;
    })
    .always(() => {
      // Task 15: log a timestamp whenever the request completes (success or fail)
      console.log(`[WeatherNow] WorldTimeAPI request completed at: ${new Date().toISOString()}`);
    });
}

// ── TASK 2: Fetch API — Geocoding + Weather (chained) ────────────────────

/**
 * Main search function — the core Fetch API chain:
 *   1. Validate input
 *   2. Geocoding API → lat / lon
 *   3. Open-Meteo forecast API → weather data
 *   4. Populate UI
 *   5. Kick off jQuery AJAX for local time (Task 3)
 *
 * All fetch calls use AbortController for a 10-second timeout.
 * HTTP errors are caught explicitly (response.ok check).
 * Network / abort errors are caught in the outer try/catch.
 *
 * @param {string} cityName - The city to search for
 */
async function fetchWeather(cityName) {
  cityName = cityName.trim();

  // Task 17: Validate — reject empty strings or fewer than 2 characters
  if (cityName.length < 2) {
    showValidation('Please enter at least 2 characters to search.');
    return;
  }

  hideError();
  showSkeletons();
  document.getElementById('search-btn').disabled = true;
  lastSearchCity = cityName;

  try {
    // ── STEP 1: Geocoding ────────────────────────────────────────────────
    const geoController = new AbortController();
    const geoTimeout    = setTimeout(() => geoController.abort(), TIMEOUT_MS);

    const geoRes = await fetch(
      `${GEO_API}?name=${encodeURIComponent(cityName)}&count=1&language=en&format=json`,
      { signal: geoController.signal }
    );
    clearTimeout(geoTimeout);

    // Task 16: Explicit HTTP error — include status code in the message
    if (!geoRes.ok) throw new Error(`Geocoding API returned HTTP ${geoRes.status}`);

    const geoData = await geoRes.json();

    // Task 6: Empty results — show error state, do NOT throw an exception
    if (!geoData.results || geoData.results.length === 0) {
      removeSkeletons();
      showError(`City "${cityName}" not found. Please check the spelling and try again.`);
      document.getElementById('search-btn').disabled = false;
      return;
    }

    const { latitude, longitude, name, country_code, timezone } = geoData.results[0];

    // ── STEP 2: Weather API ──────────────────────────────────────────────
    const weatherController = new AbortController();
    const weatherTimeout    = setTimeout(() => weatherController.abort(), TIMEOUT_MS);

    const weatherUrl =
      `${WEATHER_API}?latitude=${latitude}&longitude=${longitude}` +
      `&current_weather=true` +
      `&hourly=temperature_2m,relativehumidity_2m,windspeed_10m` +
      `&daily=temperature_2m_max,temperature_2m_min,weathercode` +
      `&timezone=auto&forecast_days=7`;

    const weatherRes = await fetch(weatherUrl, { signal: weatherController.signal });
    clearTimeout(weatherTimeout);

    if (!weatherRes.ok) throw new Error(`Weather API returned HTTP ${weatherRes.status}`);

    const weatherJson = await weatherRes.json();
    const cw          = weatherJson.current_weather;

    // Get humidity at the closest hourly index to the current hour
    const currentHour = new Date().getHours();
    const humidity    = weatherJson.hourly.relativehumidity_2m[currentHour] ?? '—';

    // Cache the result so unit switching doesn't require a new request
    lastWeatherData = {
      city:    name,
      country: country_code.toUpperCase(),
      temp:    cw.temperature,
      code:    cw.weathercode,
      humidity,
      wind:    cw.windspeed,
      daily:   weatherJson.daily,
    };

    // ── STEP 3: Update the UI ────────────────────────────────────────────
    removeSkeletons();
    populateCurrentWeather(lastWeatherData);
    populateForecast(weatherJson.daily);
    saveRecent(name); // Bonus: persist to localStorage

    // ── STEP 4: Task 3 — jQuery AJAX for local time ──────────────────────
    fetchLocalTime(timezone);

  } catch (err) {
    removeSkeletons();

    // Task 19: Distinguish AbortError (timeout) from general network errors
    if (err.name === 'AbortError') {
      showError('Request timed out after 10 seconds. Check your connection and press Retry.');
    } else {
      showError(`Network error: ${err.message}`);
    }
  } finally {
    document.getElementById('search-btn').disabled = false;
  }
}

// ── TASK 18: Debounce ─────────────────────────────────────────────────────

/**
 * Returns a debounced version of fn that only fires after delay ms of silence.
 * Prevents redundant API calls during rapid typing.
 */
function debounce(fn, delay) {
  return function (...args) {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => fn.apply(this, args), delay);
  };
}

const debouncedSearch = debounce(city => fetchWeather(city), DEBOUNCE_MS);

// ── EVENT LISTENERS ───────────────────────────────────────────────────────

// Search button click
document.getElementById('search-btn').addEventListener('click', () => {
  fetchWeather(document.getElementById('city-input').value);
});

// Enter key in search field
document.getElementById('city-input').addEventListener('keydown', e => {
  if (e.key === 'Enter') fetchWeather(document.getElementById('city-input').value);
});

// Live debounced input — fires after 500ms of inactivity
document.getElementById('city-input').addEventListener('input', e => {
  const val = e.target.value.trim();
  if (val.length >= 2) debouncedSearch(val);
});

// Retry button (inside error banner)
document.getElementById('retry-btn').addEventListener('click', () => {
  if (lastSearchCity) fetchWeather(lastSearchCity);
});

// Unit toggle — Bonus: switch °C / °F without a new API call
document.getElementById('btn-c').addEventListener('click', () => {
  currentUnit = 'C';
  document.getElementById('btn-c').classList.add('active');
  document.getElementById('btn-f').classList.remove('active');
  updateUnits();
});
document.getElementById('btn-f').addEventListener('click', () => {
  currentUnit = 'F';
  document.getElementById('btn-f').classList.add('active');
  document.getElementById('btn-c').classList.remove('active');
  updateUnits();
});

// ── INIT ──────────────────────────────────────────────────────────────────
renderChips();            // Render any previously saved recent searches
renderForecastSkeletons(); // Show skeleton placeholders until first search
