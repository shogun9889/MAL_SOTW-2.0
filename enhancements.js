/*
 * MAL SOTW 2.0 — additive responsive, archive search, and playlist shuffle.
 * Original media-room markup, styles, songDatabase, and CD modal are preserved.
 */
(() => {
    'use strict';

    const MOBILE_BREAKPOINT = 850;
    const ROOM_WIDTH = 1320;
    const ROOM_HEIGHT = 720;

    let songs = [];
    let selectedPeople = new Set();
    let selectedTags = new Set();
    let cdItems = [];

    let playlist = [];
    let playlistIndex = -1;
    let ytPlayer = null;
    let youtubeApiPromise = null;
    let usingFallbackIframe = false;
    let playbackPaused = false;
    let lastZoomTarget = null;

    const fold = (value) => String(value ?? '')
        .trim()
        .toLocaleLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');

    function getDatabase() {
        try {
            return typeof songDatabase !== 'undefined' && Array.isArray(songDatabase)
                ? songDatabase
                : [];
        } catch (error) {
            console.error('[MAL SOTW] Could not access songDatabase:', error);
            return [];
        }
    }

    function getYear(song) {
        const date = String(song.startDate || song.endDate || '');
        const match = date.match(/(20\d{2})$/);
        return match ? match[1] : '';
    }

    function splitTitleAndSinger(title) {
        const value = String(title || '').trim();
        const parts = value.split(/\s+by\s+/i);
        if (parts.length < 2) return { name: value, singer: '' };
        return { name: parts.slice(0, -1).join(' by '), singer: parts[parts.length - 1] };
    }

    function getPeople() {
        const people = new Map();
        songs.forEach((song) => {
            const label = String(song.submitter || 'Unknown').trim() || 'Unknown';
            const key = fold(label);
            if (!people.has(key)) people.set(key, label);
        });
        return [...people.entries()].sort((a, b) => a[1].localeCompare(b[1]));
    }

    function getTags() {
        const tags = new Map();
        songs.forEach((song) => {
            (Array.isArray(song.tags) ? song.tags : []).forEach((rawTag) => {
                const label = String(rawTag || '').trim();
                const key = fold(label);
                if (key && !tags.has(key)) tags.set(key, label);
            });
        });
        return [...tags.entries()].sort((a, b) => a[1].localeCompare(b[1]));
    }

    function makeChip(label, key, selected, onToggle) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'sotw-chip';
        button.textContent = label;
        button.setAttribute('aria-pressed', selected ? 'true' : 'false');
        button.addEventListener('click', () => onToggle(key, button));
        return button;
    }

    function createControls() {
        if (document.getElementById('sotw-control-dock')) return;

        const dock = document.createElement('div');
        dock.id = 'sotw-control-dock';
        dock.className = 'sotw-control-dock';
        dock.setAttribute('role', 'region');
        dock.setAttribute('aria-label', 'Archive controls');
        dock.innerHTML = `
            <div class="sotw-search-group" role="search">
                <label class="sotw-search-label" for="sotw-search-field">FIND A CD</label>
                <select id="sotw-search-field" aria-label="Search field">
                    <option value="name">Name</option>
                    <option value="singer">Singer</option>
                    <option value="submitter">Shared by</option>
                </select>
                <input id="sotw-search-query" type="text" autocomplete="off" spellcheck="false" placeholder="Search the collection…" aria-label="Search the CD collection">
                <button type="button" id="sotw-search-clear" class="sotw-search-clear" aria-label="Clear search" title="Clear search">×</button>
                <span id="sotw-search-count" class="sotw-search-count" aria-live="polite">All CDs</span>
            </div>
            <button id="sotw-shuffle-toggle" class="sotw-shuffle-toggle" type="button" aria-expanded="false" aria-controls="sotw-shuffle-panel">
                <span aria-hidden="true">⤨</span> Shuffle playlist
            </button>
        `;

        const panel = document.createElement('aside');
        panel.id = 'sotw-shuffle-panel';
        panel.className = 'sotw-shuffle-panel';
        panel.hidden = true;
        panel.setAttribute('aria-label', 'Shuffle playlist settings');
        panel.innerHTML = `
            <div class="sotw-panel-heading">
                <div>
                    <p class="sotw-kicker">THE MAL CLUB COLLECTION</p>
                    <h2>Shuffle playlist</h2>
                </div>
                <button type="button" class="sotw-panel-close" id="sotw-panel-close" aria-label="Close shuffle panel">×</button>
            </div>
            <p class="sotw-panel-copy">Build a complete randomized playlist from the songs that match your filters. The playlist plays through the TV and advances to the next track automatically.</p>

            <section class="sotw-filter-block">
                <div class="sotw-filter-heading">
                    <span>PEOPLE WHO SHARED THE SONGS</span>
                    <span class="sotw-mini-actions">
                        <button type="button" id="sotw-people-all">All</button>
                        <button type="button" id="sotw-people-none">None</button>
                    </span>
                </div>
                <div class="sotw-chip-list" id="sotw-people-list"></div>
            </section>

            <section class="sotw-filter-block">
                <div class="sotw-filter-heading">
                    <span>TAGS</span>
                    <span class="sotw-mini-actions">
                        <button type="button" id="sotw-tags-all">All</button>
                        <button type="button" id="sotw-tags-none">Any</button>
                    </span>
                </div>
                <div class="sotw-chip-list" id="sotw-tag-list"></div>
                <p class="sotw-help" id="sotw-tag-help">Tags are optional. Add tags to songs in data.js to make them available here.</p>
            </section>

            <div class="sotw-extra-filters">
                <label class="sotw-select-wrap"><span>YEAR</span><select id="sotw-year"><option value="all">Any year</option></select></label>
                <label class="sotw-rated-wrap"><input id="sotw-rated-only" type="checkbox"><span class="sotw-checkmark"></span><span>Rated songs only</span></label>
            </div>

            <div class="sotw-playlist-actions">
                <button type="button" class="sotw-build-button" id="sotw-build-playlist">⤨ Shuffle &amp; play playlist</button>
                <button type="button" class="sotw-clear-playlist" id="sotw-clear-playlist">Clear</button>
            </div>
            <div class="sotw-playback-controls">
                <button type="button" id="sotw-previous" title="Previous track" disabled>◀ Previous</button>
                <button type="button" id="sotw-pause" title="Pause or resume playlist" disabled>Ⅱ Pause</button>
                <button type="button" id="sotw-next" title="Next track" disabled>Next ▶</button>
            </div>
            <div class="sotw-playlist-status" id="sotw-playlist-status" aria-live="polite">
                <strong id="sotw-pool-count">— matching songs</strong>
                <span id="sotw-current-status">No playlist created yet</span>
            </div>
            <div class="sotw-queue-heading"><span>PLAYLIST QUEUE</span><span id="sotw-queue-count">0 tracks</span></div>
            <ol class="sotw-queue-list" id="sotw-queue-list">
                <li class="sotw-queue-empty">Your shuffled playlist will appear here.</li>
            </ol>
        `;

        document.body.append(dock, panel);
        bindControlEvents();
    }

    function bindControlEvents() {
        const toggle = document.getElementById('sotw-shuffle-toggle');
        const panel = document.getElementById('sotw-shuffle-panel');

        toggle.addEventListener('click', () => {
            const opening = panel.hidden;
            panel.hidden = !opening;
            toggle.setAttribute('aria-expanded', opening ? 'true' : 'false');
            if (opening) refreshPoolStatus();
        });
        document.getElementById('sotw-panel-close').addEventListener('click', closePanel);

        document.getElementById('sotw-people-all').addEventListener('click', () => {
            selectedPeople = new Set(getPeople().map(([key]) => key));
            renderPeople();
            filtersChanged();
        });
        document.getElementById('sotw-people-none').addEventListener('click', () => {
            selectedPeople.clear();
            renderPeople();
            filtersChanged();
        });
        document.getElementById('sotw-tags-all').addEventListener('click', () => {
            selectedTags = new Set(getTags().map(([key]) => key));
            renderTags();
            filtersChanged();
        });
        document.getElementById('sotw-tags-none').addEventListener('click', () => {
            selectedTags.clear();
            renderTags();
            filtersChanged();
        });

        document.getElementById('sotw-build-playlist').addEventListener('click', buildAndPlayPlaylist);
        document.getElementById('sotw-clear-playlist').addEventListener('click', clearPlaylist);
        document.getElementById('sotw-previous').addEventListener('click', playPrevious);
        document.getElementById('sotw-pause').addEventListener('click', togglePause);
        document.getElementById('sotw-next').addEventListener('click', playNext);
        document.getElementById('sotw-year').addEventListener('change', filtersChanged);
        document.getElementById('sotw-rated-only').addEventListener('change', filtersChanged);

        const searchQuery = document.getElementById('sotw-search-query');
        const searchField = document.getElementById('sotw-search-field');
        searchQuery.addEventListener('input', applySearch);
        searchField.addEventListener('change', applySearch);
        document.getElementById('sotw-search-clear').addEventListener('click', () => {
            searchQuery.value = '';
            applySearch();
            searchQuery.focus();
        });

        document.addEventListener('keydown', (event) => {
            if (event.key === 'Escape') {
                if (!panel.hidden) closePanel();
                if (document.activeElement === searchQuery) searchQuery.blur();
            }
        });
    }

    function closePanel() {
        const panel = document.getElementById('sotw-shuffle-panel');
        const toggle = document.getElementById('sotw-shuffle-toggle');
        if (panel) panel.hidden = true;
        if (toggle) toggle.setAttribute('aria-expanded', 'false');
    }

    function renderPeople() {
        const host = document.getElementById('sotw-people-list');
        if (!host) return;
        host.replaceChildren();
        getPeople().forEach(([key, label]) => {
            host.appendChild(makeChip(label, key, selectedPeople.has(key), (personKey, button) => {
                if (selectedPeople.has(personKey)) selectedPeople.delete(personKey);
                else selectedPeople.add(personKey);
                button.setAttribute('aria-pressed', selectedPeople.has(personKey) ? 'true' : 'false');
                filtersChanged();
            }));
        });
    }

    function renderTags() {
        const host = document.getElementById('sotw-tag-list');
        const help = document.getElementById('sotw-tag-help');
        if (!host) return;
        host.replaceChildren();
        const tags = getTags();
        if (!tags.length) {
            const empty = document.createElement('span');
            empty.className = 'sotw-no-tags';
            empty.textContent = 'No tags have been added yet';
            host.appendChild(empty);
            help.textContent = 'Add tags: ["Anime OP", "J-Pop", "Rock"] to a song in data.js. The tags will appear here automatically.';
            return;
        }
        help.textContent = 'Choose one or more tags. Songs matching at least one selected tag are included. Choose Any to ignore tags.';
        tags.forEach(([key, label]) => {
            host.appendChild(makeChip(label, key, selectedTags.has(key), (tagKey, button) => {
                if (selectedTags.has(tagKey)) selectedTags.delete(tagKey);
                else selectedTags.add(tagKey);
                button.setAttribute('aria-pressed', selectedTags.has(tagKey) ? 'true' : 'false');
                filtersChanged();
            }));
        });
    }

    function renderYears() {
        const select = document.getElementById('sotw-year');
        if (!select) return;
        const oldValue = select.value || 'all';
        const years = [...new Set(songs.map(getYear).filter(Boolean))].sort((a, b) => b.localeCompare(a));
        select.replaceChildren(new Option('Any year', 'all'));
        years.forEach((year) => select.add(new Option(year, year)));
        select.value = years.includes(oldValue) ? oldValue : 'all';
    }

    function hasRating(song) {
        const score = String(song.meanScore || '').trim();
        return score !== '' && !/^n\/?a$/i.test(score) && /\d/.test(score);
    }

    function getPool() {
        const year = document.getElementById('sotw-year')?.value || 'all';
        const ratedOnly = Boolean(document.getElementById('sotw-rated-only')?.checked);

        return songs.map((song, index) => ({ song, index })).filter(({ song }) => {
            const person = fold(song.submitter || 'Unknown');
            if (!selectedPeople.has(person)) return false;

            if (selectedTags.size) {
                const songTags = (Array.isArray(song.tags) ? song.tags : []).map(fold);
                if (!songTags.some((tag) => selectedTags.has(tag))) return false;
            }
            if (year !== 'all' && getYear(song) !== year) return false;
            if (ratedOnly && !hasRating(song)) return false;
            return true;
        });
    }

    function shuffle(items) {
        const copy = [...items];
        for (let i = copy.length - 1; i > 0; i -= 1) {
            const j = Math.floor(Math.random() * (i + 1));
            [copy[i], copy[j]] = [copy[j], copy[i]];
        }
        return copy;
    }

    function refreshPoolStatus() {
        const pool = getPool();
        const count = document.getElementById('sotw-pool-count');
        if (count) count.textContent = `${pool.length} matching song${pool.length === 1 ? '' : 's'}`;

        const build = document.getElementById('sotw-build-playlist');
        if (build) build.disabled = pool.length === 0;
    }

    function filtersChanged() {
        refreshPoolStatus();
        const status = document.getElementById('sotw-current-status');
        if (status && playlist.length) status.textContent = 'Filters changed · shuffle again to update this playlist';
    }

    function renderPlaylist() {
        const host = document.getElementById('sotw-queue-list');
        const count = document.getElementById('sotw-queue-count');
        if (!host) return;
        host.replaceChildren();
        if (count) count.textContent = `${playlist.length} track${playlist.length === 1 ? '' : 's'}`;

        if (!playlist.length) {
            const empty = document.createElement('li');
            empty.className = 'sotw-queue-empty';
            empty.textContent = 'Your shuffled playlist will appear here.';
            host.appendChild(empty);
            return;
        }

        playlist.forEach((songIndex, queuePosition) => {
            const song = songs[songIndex];
            const item = document.createElement('li');
            item.className = 'sotw-queue-item';
            if (queuePosition === playlistIndex) item.classList.add('is-current');

            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'sotw-queue-track';
            button.setAttribute('aria-current', queuePosition === playlistIndex ? 'true' : 'false');

            const number = document.createElement('span');
            number.className = 'sotw-queue-number';
            number.textContent = String(queuePosition + 1).padStart(2, '0');

            const copy = document.createElement('span');
            copy.className = 'sotw-queue-copy';
            const title = document.createElement('strong');
            title.textContent = song?.title || 'Untitled song';
            const meta = document.createElement('small');
            meta.textContent = `${song?.submitter || 'Unknown'} · ${song?.meanScore || 'Not rated'} · ${song?.startDate || ''}`;
            copy.append(title, meta);
            const state = document.createElement('span');
            state.className = 'sotw-queue-state';
            state.textContent = queuePosition === playlistIndex ? 'NOW PLAYING' : '▶';
            button.append(number, copy, state);
            button.addEventListener('click', () => startPlaylistTrack(queuePosition));
            item.appendChild(button);
            host.appendChild(item);
        });

        if (playlistIndex >= 0) {
            const active = host.children[playlistIndex];
            if (active) active.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }
    }

    function updatePlaybackControls() {
        const hasPlaylist = playlist.length > 0;
        const status = document.getElementById('sotw-current-status');
        const previous = document.getElementById('sotw-previous');
        const next = document.getElementById('sotw-next');
        const pause = document.getElementById('sotw-pause');

        if (previous) previous.disabled = !hasPlaylist || playlistIndex <= 0;
        if (next) next.disabled = !hasPlaylist || playlistIndex < 0 || playlistIndex >= playlist.length - 1;
        if (pause) {
            pause.disabled = !hasPlaylist || playlistIndex < 0;
            pause.textContent = playbackPaused ? '▶ Resume' : 'Ⅱ Pause';
        }

        if (status && hasPlaylist && playlistIndex >= 0 && playlist[playlistIndex] !== undefined) {
            const song = songs[playlist[playlistIndex]];
            status.textContent = `${playlistIndex + 1}/${playlist.length} · ${song?.title || 'Now playing'}`;
        }
    }

    function clearPlaylist() {
        playlist = [];
        playlistIndex = -1;
        playbackPaused = false;
        if (ytPlayer && typeof ytPlayer.stopVideo === 'function') ytPlayer.stopVideo();
        renderPlaylist();
        updatePlaybackControls();
        const status = document.getElementById('sotw-current-status');
        if (status) status.textContent = 'Playlist cleared';
    }

    function buildAndPlayPlaylist() {
        const pool = getPool();
        if (!pool.length) {
            const status = document.getElementById('sotw-current-status');
            if (status) status.textContent = 'No songs match these filters';
            refreshPoolStatus();
            return;
        }

        playlist = shuffle(pool.map((item) => item.index));
        playlistIndex = -1;
        playbackPaused = false;
        renderPlaylist();
        updatePlaybackControls();
        startPlaylistTrack(0);
    }

    function extractYouTubeId(rawUrl) {
        try {
            const parsed = new URL(String(rawUrl || ''), window.location.href);
            let candidate = '';
            if (parsed.hostname.includes('youtu.be')) candidate = parsed.pathname.split('/').filter(Boolean)[0] || '';
            else if (parsed.pathname.includes('/shorts/')) candidate = parsed.pathname.split('/shorts/')[1] || '';
            else if (parsed.pathname.includes('/embed/')) candidate = parsed.pathname.split('/embed/')[1] || '';
            else candidate = parsed.searchParams.get('v') || '';
            const match = candidate.match(/[A-Za-z0-9_-]{11}/);
            return match ? match[0] : '';
        } catch (_) {
            const match = String(rawUrl || '').match(/(?:youtu\.be\/|[?&]v=|\/shorts\/|\/embed\/)([A-Za-z0-9_-]{11})/);
            return match ? match[1] : '';
        }
    }

    function ensureYouTubeApi() {
        if (window.YT && window.YT.Player) return Promise.resolve(window.YT);
        if (youtubeApiPromise) return youtubeApiPromise;

        youtubeApiPromise = new Promise((resolve, reject) => {
            let settled = false;
            const finish = (error) => {
                if (settled) return;
                settled = true;
                window.clearTimeout(timeoutId);
                if (error) reject(error);
                else resolve(window.YT);
            };
            const timeoutId = window.setTimeout(() => finish(new Error('YouTube player API timed out')), 12000);
            const oldCallback = window.onYouTubeIframeAPIReady;
            window.onYouTubeIframeAPIReady = () => {
                if (typeof oldCallback === 'function') {
                    try { oldCallback(); } catch (error) { console.warn('[MAL SOTW] Existing YouTube callback failed:', error); }
                }
                finish(window.YT && window.YT.Player ? null : new Error('YouTube player API unavailable'));
            };

            let script = document.querySelector('script[data-sotw-youtube-api]') || document.querySelector('script[src*="youtube.com/iframe_api"]');
            if (!script) {
                script = document.createElement('script');
                script.src = 'https://www.youtube.com/iframe_api';
                script.async = true;
                script.dataset.sotwYoutubeApi = 'true';
                script.onerror = () => finish(new Error('Could not load YouTube player API'));
                document.head.appendChild(script);
            }
        });
        return youtubeApiPromise;
    }

    function prepareTv() {
        if (document.querySelector('.modal-overlay.active') && typeof window.closeModal === 'function') {
            window.closeModal();
        }
        if (window.innerWidth > MOBILE_BREAKPOINT) {
            const tv = document.getElementById('tv-unit');
            // Keep the camera on the TV between playlist tracks; only zoom again
            // when the user has moved the camera to a different shelf.
            if (tv && lastZoomTarget !== tv) {
                if (typeof window.resetCamera === 'function') window.resetCamera();
                window.setTimeout(() => {
                    if (typeof window.zoomCameraTo === 'function') window.zoomCameraTo(tv, 1.8);
                }, 140);
            }
        }
    }

    function showTvMessage(message) {
        const screen = document.getElementById('tv-screen');
        if (!screen) return;
        const messageBox = document.createElement('div');
        messageBox.className = 'sotw-tv-message';
        messageBox.textContent = message;
        screen.replaceChildren(messageBox);
    }

    function startPlaylistTrack(queuePosition) {
        if (queuePosition < 0 || queuePosition >= playlist.length) return;
        const songIndex = playlist[queuePosition];
        const song = songs[songIndex];
        if (!song) return;

        playlistIndex = queuePosition;
        playbackPaused = false;
        renderPlaylist();
        updatePlaybackControls();
        prepareTv();

        const videoId = extractYouTubeId(song.link);
        if (!videoId) {
            showTvMessage('This entry does not contain a valid YouTube video link. Use Next to continue.');
            const status = document.getElementById('sotw-current-status');
            if (status) status.textContent = `Cannot play: ${song.title || 'Unknown song'}`;
            return;
        }

        const screen = document.getElementById('tv-screen');
        if (!screen) return;
        screen.innerHTML = '<div id="sotw-youtube-player"></div>';
        const fallbackLink = document.createElement('a');
        fallbackLink.className = 'tv-fallback-btn sotw-tv-fallback';
        fallbackLink.href = String(song.link || '#');
        fallbackLink.target = '_blank';
        fallbackLink.rel = 'noopener noreferrer';
        fallbackLink.textContent = '↗ Open directly on YouTube';
        screen.appendChild(fallbackLink);

        if (ytPlayer && typeof ytPlayer.destroy === 'function') {
            try { ytPlayer.destroy(); } catch (_) { /* player may already be detached */ }
            ytPlayer = null;
        }
        usingFallbackIframe = false;

        ensureYouTubeApi().then((YT) => {
            const mount = document.getElementById('sotw-youtube-player');
            if (!mount || playlistIndex !== queuePosition) return;
            ytPlayer = new YT.Player(mount, {
                width: '100%',
                height: '100%',
                videoId,
                playerVars: {
                    autoplay: 1,
                    controls: 1,
                    rel: 0,
                    playsinline: 1,
                    modestbranding: 1
                },
                events: {
                    onReady: (event) => event.target.playVideo(),
                    onStateChange: (event) => {
                        if (event.data === YT.PlayerState.ENDED) playNext();
                        if (event.data === YT.PlayerState.PAUSED) {
                            playbackPaused = true;
                            updatePlaybackControls();
                        }
                        if (event.data === YT.PlayerState.PLAYING) {
                            playbackPaused = false;
                            updatePlaybackControls();
                        }
                    },
                    onError: () => {
                        const status = document.getElementById('sotw-current-status');
                        if (status) status.textContent = 'Video unavailable · skipping to the next track…';
                        window.setTimeout(() => {
                            if (playlistIndex === queuePosition) playNext();
                        }, 1800);
                    }
                }
            });
        }).catch((error) => {
            console.warn('[MAL SOTW] YouTube API unavailable; using regular embed:', error);
            if (playlistIndex !== queuePosition) return;
            usingFallbackIframe = true;
            const playerHost = document.getElementById('sotw-youtube-player');
            if (!playerHost) return;
            const iframe = document.createElement('iframe');
            iframe.src = `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&controls=1&rel=0&enablejsapi=1&playsinline=1`;
            iframe.title = song.title || 'YouTube player';
            iframe.style.width = '100%';
            iframe.style.height = '100%';
            iframe.style.display = 'block';
            iframe.allow = 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share';
            iframe.allowFullscreen = true;
            iframe.frameBorder = '0';
            playerHost.replaceWith(iframe);
        });
    }

    function playPrevious() {
        if (playlistIndex > 0) startPlaylistTrack(playlistIndex - 1);
    }

    function playNext() {
        if (!playlist.length || playlistIndex < 0) return;
        if (playlistIndex < playlist.length - 1) {
            startPlaylistTrack(playlistIndex + 1);
        } else {
            playbackPaused = true;
            if (ytPlayer && typeof ytPlayer.stopVideo === 'function') ytPlayer.stopVideo();
            const status = document.getElementById('sotw-current-status');
            if (status) status.textContent = `Playlist complete · ${playlist.length} tracks played`;
            updatePlaybackControls();
        }
    }

    function togglePause() {
        if (playlistIndex < 0) return;
        if (ytPlayer) {
            if (playbackPaused) ytPlayer.playVideo();
            else ytPlayer.pauseVideo();
            return;
        }
        const iframe = document.querySelector('#tv-screen iframe');
        if (iframe?.contentWindow) {
            const command = playbackPaused ? 'playVideo' : 'pauseVideo';
            iframe.contentWindow.postMessage(JSON.stringify({ event: 'command', func: command, args: [] }), 'https://www.youtube-nocookie.com');
            playbackPaused = !playbackPaused;
            updatePlaybackControls();
        }
    }

    function applySearch() {
        const query = fold(document.getElementById('sotw-search-query')?.value || '');
        const field = document.getElementById('sotw-search-field')?.value || 'name';
        const terms = query.split(/\s+/).filter(Boolean);
        let matches = 0;

        cdItems.forEach((card, index) => {
            const song = songs[index];
            if (!song) return;
            const titleParts = splitTitleAndSinger(song.title);
            let searchValue = '';
            if (field === 'submitter') searchValue = song.submitter || 'Unknown';
            else if (field === 'singer') searchValue = song.singer || song.artist || titleParts.singer;
            else searchValue = song.name || titleParts.name;

            const haystack = fold(searchValue);
            const isMatch = !terms.length || terms.every((term) => haystack.includes(term));
            card.classList.toggle('sotw-search-match', terms.length > 0 && isMatch);
            card.classList.toggle('sotw-search-dim', terms.length > 0 && !isMatch);
            card.dataset.sotwSearchMatch = isMatch ? 'true' : 'false';
            if (terms.length && isMatch) matches += 1;
        });

        const count = document.getElementById('sotw-search-count');
        if (count) {
            if (!terms.length) count.textContent = 'All CDs';
            else count.textContent = matches ? `${matches} CD${matches === 1 ? '' : 's'} found` : 'No matches';
        }
    }

    function fitRoomToScreen() {
        const room = document.getElementById('media-center');
        if (!room) return;

        if (window.innerWidth <= MOBILE_BREAKPOINT) {
            room.style.transform = 'none';
            lastZoomTarget = null;
            if (typeof isZoomedIn !== 'undefined' && isZoomedIn) {
                isZoomedIn = false;
                const zoomButton = document.getElementById('zoom-out-btn');
                if (zoomButton) zoomButton.classList.remove('show');
            }
            return;
        }

        if (typeof isZoomedIn !== 'undefined' && isZoomedIn) return;
        const availableWidth = Math.max(320, window.innerWidth - 48);
        const availableHeight = Math.max(240, window.innerHeight - 96);
        const scale = Math.min(availableWidth / ROOM_WIDTH, availableHeight / ROOM_HEIGHT, 1.38);
        room.style.transformOrigin = 'center center';
        room.style.transform = `translate(0px, 0px) scale(${scale})`;
    }

    function installResponsiveCamera() {
        const originalZoom = window.zoomCameraTo;
        const originalReset = window.resetCamera;
        window.autoFitRoom = fitRoomToScreen;
        if (typeof originalZoom === 'function') {
            window.zoomCameraTo = function responsiveZoomCameraTo(...args) {
                if (window.innerWidth <= MOBILE_BREAKPOINT) return;
                lastZoomTarget = args[0] || null;
                return originalZoom.apply(this, args);
            };
        }
        if (typeof originalReset === 'function') {
            window.resetCamera = function responsiveResetCamera(...args) {
                lastZoomTarget = null;
                return originalReset.apply(this, args);
            };
        }
        window.addEventListener('resize', fitRoomToScreen, { passive: true });
        window.addEventListener('orientationchange', () => requestAnimationFrame(fitRoomToScreen), { passive: true });
        fitRoomToScreen();
    }

    function initialize() {
        if (document.documentElement.dataset.sotwEnhancementsLoaded === 'true') return;
        document.documentElement.dataset.sotwEnhancementsLoaded = 'true';

        songs = getDatabase();
        if (!songs.length) {
            console.warn('[MAL SOTW] songDatabase is empty or unavailable. Archive enhancements were not added.');
            return;
        }

        // The original renderer creates CDs in songDatabase order, so this keeps each
        // cover/case attached to the matching entry without changing original markup.
        cdItems = [...document.querySelectorAll('.cd-item')];
        cdItems.forEach((card, index) => {
            card.dataset.sotwSongIndex = String(index);
            if (songs[index]) card.setAttribute('aria-label', `Open ${songs[index].title}`);
        });
        selectedPeople = new Set(getPeople().map(([key]) => key));

        createControls();
        renderPeople();
        renderTags();
        renderYears();
        refreshPoolStatus();
        installResponsiveCamera();
        applySearch();
        requestAnimationFrame(fitRoomToScreen);
    }

    // The original 2.0 page creates its CD elements in window.onload.
    if (document.readyState === 'complete') initialize();
    else window.addEventListener('load', () => requestAnimationFrame(initialize), { once: true });
})();
