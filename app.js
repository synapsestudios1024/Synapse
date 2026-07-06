/**
 * 고품격 2인 오목 온라인 - app.js (오프라인 지원 및 최적화 완료)
 * Node.js API 폴링 기반 실시간 게임 동기화 & 단일 기기 오프라인 대국 지원
 */

// ─── 1. 전역 상태 ───────────────────────────────────────────────
const STATE = {
    myId: '',
    myName: '',
    myScore: { win: 0, draw: 0, lose: 0 },
    opponentName: '',
    opponentScore: { win: 0, draw: 0, lose: 0 },

    currentRoom: null,
    myStone: null,       // 온라인 플레이: 'B' 또는 'W', 오프라인 플레이: null(차례에 따라 기기에서 결정)
    isOffline: false,    // 오프라인 모드 구분 플래그

    boardSize: 15,
    boardData: [],
    selectedPos: null,
    currentTurn: 'B',

    timer: 20,
    timerInterval: null,
    pollInterval: null,
    processedMovesCount: 0,
};

// ─── 2. 계정 초기화 ──────────────────────────────────────────────
function initDeviceAccount() {
    let deviceId = localStorage.getItem('omok_device_id');
    if (!deviceId) {
        deviceId = 'DEV_' + Math.random().toString(36).substr(2, 9);
        localStorage.setItem('omok_device_id', deviceId);
    }
    // 탭/창마다 고유 세션 ID 생성
    STATE.myId = deviceId + '_' + Date.now() + '_' + Math.random().toString(36).substr(2, 6);

    let myName = localStorage.getItem('omok_device_name');
    if (!myName) {
        const randNum = String(Math.floor(Math.random() * 9999) + 1).padStart(4, '0');
        myName = `USER_${randNum}`;
        localStorage.setItem('omok_device_name', myName);
    }
    STATE.myName = myName;

    let score = localStorage.getItem('omok_device_score');
    if (score) {
        try { STATE.myScore = JSON.parse(score); } catch (_) {}
    }

    document.getElementById('display-username').textContent = STATE.myName;
    updateScoreUI();
}

function updateScoreUI() {
    if (STATE.isOffline) {
        document.getElementById('self-score').textContent = '';
        document.getElementById('opponent-score').textContent = '';
    } else {
        document.getElementById('self-score').textContent =
            `승 ${STATE.myScore.win} 무 ${STATE.myScore.draw} 패 ${STATE.myScore.lose}`;
        document.getElementById('opponent-score').textContent =
            `승 ${STATE.opponentScore.win} 무 ${STATE.opponentScore.draw} 패 ${STATE.opponentScore.lose}`;
    }
}

// ─── 3. API 유틸 ─────────────────────────────────────────────────
async function apiCall(action, data = null) {
    if (STATE.isOffline) return { success: false, message: '오프라인 상태입니다.' };
    try {
        let url = `/api/${action}`;
        let options;

        if (action === 'get') {
            if (data && data.pin) url += `?pin=${data.pin}`;
            options = { method: 'GET' };
        } else {
            options = {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(data)
            };
        }

        const response = await fetch(url, options);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return await response.json();
    } catch (e) {
        return { success: false, message: '서버 연결에 실패했습니다.' };
    }
}

// ─── 4. 이벤트 리스너 등록 ───────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
    initDeviceAccount();
    setupAmbientMusic();
    setupLobbyEventListeners();
    setupCanvas();
});

function setupLobbyEventListeners() {
    // 이름 변경
    const modalName = document.getElementById('modal-name');
    const inputUsername = document.getElementById('input-username');

    document.getElementById('btn-edit-name').addEventListener('click', () => {
        inputUsername.value = STATE.myName;
        modalName.classList.add('active');
    });
    document.getElementById('btn-name-cancel').addEventListener('click', () => {
        modalName.classList.remove('active');
    });
    document.getElementById('btn-name-save').addEventListener('click', () => {
        const val = inputUsername.value.trim();
        if (val.length >= 2) {
            STATE.myName = val;
            localStorage.setItem('omok_device_name', val);
            document.getElementById('display-username').textContent = val;
            modalName.classList.remove('active');
        } else {
            alert('이름은 최소 2글자 이상이어야 합니다.');
        }
    });

    // 화면 전환 (게임하기 클릭)
    document.getElementById('btn-play-trigger').addEventListener('click', () => {
        showScreen('screen-setup');
        showSetupSubScreen('setup-menu');
    });

    // 게임 방식 대분류 선택
    document.getElementById('btn-mode-online').addEventListener('click', () => {
        STATE.isOffline = false;
        showSetupSubScreen('setup-online-choice');
    });

    document.getElementById('btn-mode-offline').addEventListener('click', () => {
        STATE.isOffline = true;
        startOfflineGame();
    });

    document.getElementById('btn-setup-back').addEventListener('click', () => {
        stopPolling();
        if (STATE.currentRoom) apiCall('leave', { pin: STATE.currentRoom.pin });
        resetGameState();
        showScreen('screen-lobby');
    });

    // 방 만들기
    document.getElementById('btn-create-room').addEventListener('click', async () => {
        const res = await apiCall('create', {
            hostId: STATE.myId,
            hostName: STATE.myName,
            hostScore: STATE.myScore
        });
        if (res.success) {
            STATE.currentRoom = {
                pin: res.pin,
                hostId: STATE.myId,
                hostName: STATE.myName,
                hostScore: STATE.myScore,
                status: 'waiting'
            };
            document.getElementById('display-pin-code').textContent = res.pin;
            showSetupSubScreen('setup-create');
            startPolling(res.pin);
        } else {
            alert('방 생성에 실패했습니다. 서버 상태를 확인해 주세요.');
        }
    });

    // 방 입장 트리거
    document.getElementById('btn-join-room-trigger').addEventListener('click', () => {
        document.getElementById('input-pin-code').value = '';
        showSetupSubScreen('setup-join');
    });

    document.getElementById('btn-join-room').addEventListener('click', async () => {
        const pin = document.getElementById('input-pin-code').value.trim();
        if (pin.length !== 6) { alert('올바른 6자리 PIN 코드를 입력하세요.'); return; }

        const res = await apiCall('join', {
            pin,
            guestId: STATE.myId,
            guestName: STATE.myName,
            guestScore: STATE.myScore
        });
        if (res.success) {
            STATE.currentRoom = res.room;
            STATE.myStone = res.room.guestStone;
            startGame();
            startPolling(pin);
        } else {
            alert(res.message || '입장할 수 없습니다. PIN 번호가 올바르지 않거나 대기 중인 방이 없습니다.');
        }
    });

    // 착수 버튼
    document.getElementById('btn-place-stone').addEventListener('click', async () => {
        if (!STATE.selectedPos) return;

        // 온라인 체크용 가드 (오프라인 모드는 항상 차례가 있는 것으로 판단)
        if (!STATE.isOffline && STATE.currentTurn !== STATE.myStone) return;

        const { x, y } = STATE.selectedPos;

        if (STATE.isOffline) {
            // 오프라인 착수 처리
            placeStoneOnBoard(x, y, STATE.currentTurn);
            
            if (checkWinCondition(x, y, STATE.currentTurn)) {
                const turnKoName = STATE.currentTurn === 'B' ? '흑(Black)' : '백(White)';
                handleGameEnd('win', `${turnKoName}이(가) 오목을 완성하여 승리했습니다!`);
                return;
            }
            if (checkDrawCondition()) {
                handleGameEnd('draw', '모든 칸이 채워져 무승부입니다.');
                return;
            }

            // 턴 교체
            STATE.currentTurn = STATE.currentTurn === 'B' ? 'W' : 'B';
            resetTimer();
            drawBoard();
            checkMyTurn();
        } else {
            // 온라인 착수 처리
            const res = await apiCall('move', {
                pin: STATE.currentRoom.pin,
                x, y,
                stone: STATE.myStone,
                senderId: STATE.myId
            });

            if (res.success) {
                placeStoneOnBoard(x, y, STATE.myStone);
                STATE.processedMovesCount++;

                if (checkWinCondition(x, y, STATE.myStone)) {
                    handleGameEnd('win', '오목을 완성하여 승리했습니다!');
                    apiCall('leave', { pin: STATE.currentRoom.pin });
                    return;
                }
                if (checkDrawCondition()) {
                    handleGameEnd('draw', '모든 칸이 채워져 무승부입니다.');
                    apiCall('leave', { pin: STATE.currentRoom.pin });
                    return;
                }

                // 턴 교체
                STATE.currentTurn = STATE.myStone === 'B' ? 'W' : 'B';
                resetTimer();
                drawBoard();
                checkMyTurn();
            }
        }
    });

    // 기권
    document.getElementById('btn-leave-game').addEventListener('click', async () => {
        if (STATE.isOffline) {
            if (confirm('정말로 게임을 종료하고 나가시겠습니까?')) {
                resetGameState();
                showScreen('screen-lobby');
            }
        } else {
            if (confirm('정말로 기권하고 게임에서 나가시겠습니까?')) {
                await apiCall('leave', { pin: STATE.currentRoom.pin });
                handleGameEnd('lose', '기권하여 패배했습니다.');
            }
        }
    });

    // 로비 복귀
    document.getElementById('btn-go-lobby').addEventListener('click', () => {
        document.getElementById('screen-gameover').className = 'gameover-overlay';
        resetGameState();
        showScreen('screen-lobby');
    });

    // BGM 토글
    const audioBtn = document.getElementById('btn-toggle-bgm');
    audioBtn.addEventListener('click', toggleAmbientMusic);
}

function showScreen(screenId) {
    document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
    document.getElementById(screenId).classList.add('active');
}

function showSetupSubScreen(subId) {
    document.querySelectorAll('.setup-sub-screen').forEach(s => s.classList.remove('active'));
    document.getElementById(subId).classList.add('active');
}

function resetGameState() {
    stopPolling();
    if (STATE.timerInterval) {
        clearInterval(STATE.timerInterval);
        STATE.timerInterval = null;
    }
    STATE.currentRoom = null;
    STATE.myStone = null;
    STATE.isOffline = false;
    STATE.boardData = [];
    STATE.selectedPos = null;
    STATE.currentTurn = 'B';
    STATE.processedMovesCount = 0;
    STATE.opponentName = '';
    STATE.opponentScore = { win: 0, draw: 0, lose: 0 };
    // 타이머 바 숨기기
    document.getElementById('timer-container-self').style.display = 'none';
    document.getElementById('timer-container-opponent').style.display = 'none';
}

// ─── 5. 폴링 ─────────────────────────────────────────────────────
function startPolling(pin) {
    stopPolling();
    STATE.pollInterval = setInterval(async () => {
        if (!STATE.currentRoom || STATE.isOffline) return;
        const res = await apiCall('get', { pin });
        if (!res.success || !res.room) return;

        const room = res.room;

        // 호스트: 게스트 입장 감지 → 게임 시작
        if (STATE.currentRoom.status === 'waiting' && room.status === 'playing') {
            STATE.currentRoom = room;
            STATE.myStone = room.hostStone;
            startGame();
        }

        // 인게임 동기화
        if (room.status === 'playing' && room.moves.length > STATE.processedMovesCount) {
            for (let i = STATE.processedMovesCount; i < room.moves.length; i++) {
                const move = room.moves[i];
                if (move.senderId === STATE.myId) continue; // 내 착수는 이미 반영

                if (move.type === 'timeout') {
                    // 상대 타임아웃 → 내 턴
                    STATE.currentTurn = STATE.myStone;
                    resetTimer();
                    checkMyTurn();
                } else {
                    // 상대 착수
                    placeStoneOnBoard(move.x, move.y, move.stone);

                    if (checkWinCondition(move.x, move.y, move.stone)) {
                        handleGameEnd('lose', '상대방이 오목을 완성했습니다.');
                        stopPolling();
                        return;
                    }

                    STATE.currentTurn = STATE.myStone;
                    resetTimer();
                    drawBoard();
                    checkMyTurn();
                }
            }
            STATE.processedMovesCount = room.moves.length;
        }

        // 상대 퇴장
        if (room.status === 'left' && STATE.currentRoom && STATE.currentRoom.status === 'playing') {
            handleGameEnd('win', '상대방이 게임에서 퇴장했습니다.');
            stopPolling();
        }
    }, 1000);
}

function stopPolling() {
    if (STATE.pollInterval) {
        clearInterval(STATE.pollInterval);
        STATE.pollInterval = null;
    }
}

// ─── 6. 오프라인 로컬 대국 시작 ──────────────────────────────────────
function startOfflineGame() {
    showScreen('screen-game');

    // UI 레이아웃 로컬에 맞게 맞춤
    document.getElementById('opponent-name').textContent = '백(White)';
    document.getElementById('self-name').textContent = '흑(Black)';
    
    // 점수판은 가림
    document.getElementById('opponent-score').textContent = '';
    document.getElementById('self-score').textContent = '';

    const selfInd = document.getElementById('self-stone-color');
    const oppInd  = document.getElementById('opponent-stone-color');
    selfInd.className = 'stone-indicator black';
    oppInd.className  = 'stone-indicator white';

    STATE.boardData = Array(STATE.boardSize).fill(null).map(() => Array(STATE.boardSize).fill(null));
    STATE.selectedPos = null;
    STATE.currentTurn = 'B'; // 흑 선공

    // 오프라인 대국 시작
    requestAnimationFrame(() => {
        resizeCanvas();
        resetTimer();
        checkMyTurn();
    });
}

// ─── 6. 온라인 게임 시작 ──────────────────────────────────────────────
function startGame() {
    showScreen('screen-game');

    const room = STATE.currentRoom;
    const amIHost = (room.hostId === STATE.myId);

    if (!STATE.myStone) {
        STATE.myStone = amIHost ? room.hostStone : room.guestStone;
    }

    if (amIHost) {
        STATE.opponentName = room.guestName || '상대방';
        STATE.opponentScore = room.guestScore || { win: 0, draw: 0, lose: 0 };
    } else {
        STATE.opponentName = room.hostName || '방장';
        STATE.opponentScore = room.hostScore || { win: 0, draw: 0, lose: 0 };
    }

    document.getElementById('opponent-name').textContent = STATE.opponentName;
    document.getElementById('self-name').textContent = STATE.myName;
    updateScoreUI();

    const selfInd = document.getElementById('self-stone-color');
    const oppInd  = document.getElementById('opponent-stone-color');
    if (STATE.myStone === 'B') {
        selfInd.className = 'stone-indicator black';
        oppInd.className  = 'stone-indicator white';
    } else {
        selfInd.className = 'stone-indicator white';
        oppInd.className  = 'stone-indicator black';
    }

    STATE.boardData = Array(STATE.boardSize).fill(null).map(() => Array(STATE.boardSize).fill(null));
    STATE.selectedPos = null;
    STATE.currentTurn = 'B';
    STATE.processedMovesCount = 0;

    // 화면 전환 후 레이아웃 확정 뒤 캔버스 크기 재계산
    requestAnimationFrame(() => {
        resizeCanvas();
        resetTimer();
        checkMyTurn();
    });
}

// ─── 7. 타이머 ───────────────────────────────────────────────────
function updateTimerBarPosition() {
    // 오프라인 모드에서는 currentTurn 'B'이면 하단(흑), 'W'이면 상단(백)으로 매칭
    const isMyTurn = STATE.isOffline ? (STATE.currentTurn === 'B') : (STATE.currentTurn === STATE.myStone);
    document.getElementById('timer-container-self').style.display     = isMyTurn ? 'block' : 'none';
    document.getElementById('timer-container-opponent').style.display = isMyTurn ? 'none'  : 'block';
}

function resetTimer() {
    if (STATE.timerInterval) {
        clearInterval(STATE.timerInterval);
        STATE.timerInterval = null;
    }
    STATE.timer = 20;

    updateTimerBarPosition();

    const isMyTurn = STATE.isOffline ? (STATE.currentTurn === 'B') : (STATE.currentTurn === STATE.myStone);
    const timerBar = document.getElementById(isMyTurn ? 'timer-bar-self' : 'timer-bar-opponent');
    timerBar.style.width = '100%';
    timerBar.style.backgroundColor = 'var(--accent-cyan)';

    STATE.timerInterval = setInterval(() => {
        STATE.timer -= 0.1;
        const pct = (STATE.timer / 20) * 100;
        timerBar.style.width = `${Math.max(0, pct)}%`;
        if (STATE.timer <= 5)  timerBar.style.backgroundColor = 'var(--accent-red)';
        if (STATE.timer <= 0)  { 
            clearInterval(STATE.timerInterval); 
            STATE.timerInterval = null;
            handleTimeout(); 
        }
    }, 100);
}

async function handleTimeout() {
    if (STATE.isOffline) {
        // 오프라인 모드 타임아웃: 경고 메세지 없이 자동으로 턴을 다음 사람에게 넘김
        STATE.currentTurn = STATE.currentTurn === 'B' ? 'W' : 'B';
        STATE.selectedPos = null;
        resetTimer();
        drawBoard();
        checkMyTurn();
        return;
    }

    if (!STATE.currentRoom || STATE.currentTurn !== STATE.myStone) return;

    await apiCall('timeout', { pin: STATE.currentRoom.pin, senderId: STATE.myId });

    STATE.currentTurn = STATE.myStone === 'B' ? 'W' : 'B';
    STATE.selectedPos = null;
    drawBoard();
    checkMyTurn();
}

function checkMyTurn() {
    const isMyTurn = STATE.isOffline ? true : (STATE.currentTurn === STATE.myStone);
    const btn = document.getElementById('btn-place-stone');
    
    if (STATE.isOffline) {
        const turnName = STATE.currentTurn === 'B' ? '흑' : '백';
        btn.textContent = `${turnName} 착수하기`;
        btn.disabled = !STATE.selectedPos;
    } else {
        btn.textContent = isMyTurn ? '착수하기' : '상대 대기중...';
        btn.disabled = isMyTurn ? !STATE.selectedPos : true;
    }
    updateTimerBarPosition();
}

// ─── 8. 캔버스 ───────────────────────────────────────────────────
let canvas, ctx;

function setupCanvas() {
    canvas = document.getElementById('board-canvas');
    ctx = canvas.getContext('2d');

    window.addEventListener('resize', () => requestAnimationFrame(resizeCanvas));

    const boardDiv = document.getElementById('omok-board');
    boardDiv.addEventListener('pointerdown', handleBoardClick);
    boardDiv.addEventListener('touchstart', handleBoardClick, { passive: true });
}

function resizeCanvas() {
    const boardDiv = document.getElementById('omok-board');
    const rect = boardDiv.getBoundingClientRect();
    const size = Math.min(rect.width, rect.height);
    if (size === 0) return;

    canvas.width  = size * window.devicePixelRatio;
    canvas.height = size * window.devicePixelRatio;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.scale(window.devicePixelRatio, window.devicePixelRatio);
    drawBoard();
}

function drawBoard() {
    if (!canvas || !ctx) return;
    const size = canvas.width / window.devicePixelRatio;
    if (size === 0) return;

    ctx.clearRect(0, 0, size, size);

    const padding = size / (STATE.boardSize + 1);
    const spacing = (size - padding * 2) / (STATE.boardSize - 1);

    // 격자
    ctx.strokeStyle = '#6d451e';
    ctx.lineWidth = 1;
    for (let i = 0; i < STATE.boardSize; i++) {
        ctx.beginPath();
        ctx.moveTo(padding, padding + i * spacing);
        ctx.lineTo(size - padding, padding + i * spacing);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(padding + i * spacing, padding);
        ctx.lineTo(padding + i * spacing, size - padding);
        ctx.stroke();
    }

    // 화점 (별)
    ctx.fillStyle = '#6d451e';
    [3, 7, 11].forEach(r => [3, 7, 11].forEach(c => {
        ctx.beginPath();
        ctx.arc(padding + r * spacing, padding + c * spacing, 4, 0, Math.PI * 2);
        ctx.fill();
    }));

    // 돌 선택 미리보기 (반투명)
    const turnStone = STATE.isOffline ? STATE.currentTurn : STATE.myStone;
    const activeUserTurn = STATE.isOffline ? true : (STATE.currentTurn === STATE.myStone);
    
    if (STATE.selectedPos && activeUserTurn) {
        ctx.save();
        ctx.globalAlpha = 0.5;
        drawStone(padding + STATE.selectedPos.x * spacing, padding + STATE.selectedPos.y * spacing, turnStone);
        ctx.restore();
    }

    // 이미 놓인 돌들
    if (!STATE.boardData || STATE.boardData.length === 0) return;
    for (let y = 0; y < STATE.boardSize; y++) {
        for (let x = 0; x < STATE.boardSize; x++) {
            if (STATE.boardData[y][x]) {
                drawStone(padding + x * spacing, padding + y * spacing, STATE.boardData[y][x]);
            }
        }
    }
}

function drawStone(x, y, color) {
    const size    = canvas.width / window.devicePixelRatio;
    const padding = size / (STATE.boardSize + 1);
    const spacing = (size - padding * 2) / (STATE.boardSize - 1);
    const radius  = spacing * 0.44;

    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);

    ctx.shadowColor   = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur    = 8;
    ctx.shadowOffsetY = 3;

    const grad = ctx.createRadialGradient(x - radius * 0.3, y - radius * 0.3, radius * 0.1, x, y, radius);
    if (color === 'B') {
        grad.addColorStop(0, '#555');
        grad.addColorStop(1, '#000');
    } else {
        grad.addColorStop(0, '#fff');
        grad.addColorStop(1, '#ddd');
    }
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
    ctx.strokeStyle = color === 'B' ? '#111' : '#bbb';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
}

function handleBoardClick(e) {
    if (!STATE.boardData || STATE.boardData.length === 0) return;
    
    // 온라인일 때만 차례 판정 잠금
    if (!STATE.isOffline) {
        if (!STATE.myStone) return;
        if (STATE.currentTurn !== STATE.myStone) return;
    }

    const boardDiv = document.getElementById('omok-board');
    const rect = boardDiv.getBoundingClientRect();

    const clientX = e.clientX ?? (e.touches?.[0]?.clientX);
    const clientY = e.clientY ?? (e.touches?.[0]?.clientY);
    if (clientX == null) return;

    const size = rect.width;
    if (size === 0) return;

    const padding = size / (STATE.boardSize + 1);
    const spacing = (size - padding * 2) / (STATE.boardSize - 1);

    const gridX = Math.round((clientX - rect.left - padding) / spacing);
    const gridY = Math.round((clientY - rect.top  - padding) / spacing);

    if (gridX < 0 || gridX >= STATE.boardSize || gridY < 0 || gridY >= STATE.boardSize) return;
    if (STATE.boardData[gridY][gridX]) return;

    STATE.selectedPos = { x: gridX, y: gridY };
    drawBoard();
    checkMyTurn();
}

function placeStoneOnBoard(x, y, stone) {
    STATE.boardData[y][x] = stone;
    STATE.selectedPos = null;
    drawBoard();
}

// ─── 9. 승리·무승부 판정 ─────────────────────────────────────────
function checkWinCondition(x, y, stone) {
    const dirs = [{ dx:1,dy:0 }, { dx:0,dy:1 }, { dx:1,dy:1 }, { dx:1,dy:-1 }];
    for (const { dx, dy } of dirs) {
        let count = 1;
        for (const sign of [1, -1]) {
            let tx = x + dx * sign, ty = y + dy * sign;
            while (tx >= 0 && tx < STATE.boardSize && ty >= 0 && ty < STATE.boardSize
                   && STATE.boardData[ty][tx] === stone) {
                count++; tx += dx * sign; ty += dy * sign;
            }
        }
        if (count >= 5) return true;
    }
    return false;
}

function checkDrawCondition() {
    return STATE.boardData.every(row => row.every(cell => cell !== null));
}

// ─── 10. 게임 종료 ───────────────────────────────────────────────
function handleGameEnd(result, msg) {
    if (STATE.timerInterval) {
        clearInterval(STATE.timerInterval);
        STATE.timerInterval = null;
    }
    stopPolling();

    const overlay = document.getElementById('screen-gameover');
    const title   = document.getElementById('gameover-title');

    if (STATE.isOffline) {
        title.textContent = 'GAME OVER 🏁';
        overlay.className = 'gameover-overlay active';
    } else {
        if (result === 'win') {
            STATE.myScore.win++;
            title.textContent = 'VICTORY 🏆';
            overlay.className = 'gameover-overlay active';
        } else if (result === 'lose') {
            STATE.myScore.lose++;
            title.textContent = 'DEFEAT 💀';
            overlay.className = 'gameover-overlay active lose';
        } else {
            STATE.myScore.draw++;
            title.textContent = 'DRAW 🤝';
            overlay.className = 'gameover-overlay active';
        }
        localStorage.setItem('omok_device_score', JSON.stringify(STATE.myScore));
        updateScoreUI();
    }

    document.getElementById('gameover-message').textContent = msg;
    STATE.currentRoom = null;
}

// ─── 11. 앰비언트 음악 (Web Audio API) ──────────────────────────
let audioCtx = null;
let ambientNodes = [];
let ambientPlaying = false;

function setupAmbientMusic() {
    const btn = document.getElementById('btn-toggle-bgm');
    btn.addEventListener('click', toggleAmbientMusic);
}

function toggleAmbientMusic() {
    const btn = document.getElementById('btn-toggle-bgm');
    if (ambientPlaying) {
        stopAmbientMusic();
        btn.textContent = '🔇';
    } else {
        startAmbientMusic();
        btn.textContent = '🎵';
    }
}

function startAmbientMusic() {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    ambientPlaying = true;
    scheduleAmbientLoop();
}

function stopAmbientMusic() {
    ambientPlaying = false;
    ambientNodes.forEach(n => { try { n.stop(); } catch(_) {} });
    ambientNodes = [];
}

// 차분한 페달 노트 코드 시퀀스 (Am 계열)
const CHORD_SEQ = [
    [220.0, 261.6, 329.6],  // Am
    [196.0, 246.9, 293.7],  // G
    [174.6, 220.0, 261.6],  // F
    [196.0, 246.9, 329.6],  // G
];
let chordIndex = 0;

function scheduleAmbientLoop() {
    if (!ambientPlaying || !audioCtx) return;

    const chord = CHORD_SEQ[chordIndex % CHORD_SEQ.length];
    chordIndex++;

    const masterGain = audioCtx.createGain();
    masterGain.gain.setValueAtTime(0, audioCtx.currentTime);
    masterGain.gain.linearRampToValueAtTime(0.06, audioCtx.currentTime + 1.5);
    masterGain.gain.linearRampToValueAtTime(0.0,  audioCtx.currentTime + 7.0);
    masterGain.connect(audioCtx.destination);

    chord.forEach(freq => {
        const osc = audioCtx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, audioCtx.currentTime);

        // 미세한 비브라토
        const lfo = audioCtx.createOscillator();
        const lfoGain = audioCtx.createGain();
        lfo.frequency.value = 0.3;
        lfoGain.gain.value = 0.5;
        lfo.connect(lfoGain);
        lfoGain.connect(osc.frequency);
        lfo.start();

        osc.connect(masterGain);
        osc.start(audioCtx.currentTime);
        osc.stop(audioCtx.currentTime + 7.5);

        ambientNodes.push(osc, lfo);
    });

    // 7초 후 다음 코드
    setTimeout(() => {
        if (ambientPlaying) scheduleAmbientLoop();
    }, 7000);
}
