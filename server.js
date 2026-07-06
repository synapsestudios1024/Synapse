const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = 8080;

const MIME_TYPES = {
    '.html': 'text/html',
    '.css': 'text/css',
    '.js': 'text/javascript',
    '.wav': 'audio/wav',
    '.mp3': 'audio/mpeg'
};

// 실시간 게임 중계를 위한 메모리 저장소 및 폴링 데이터 베이스
const activeRooms = {}; // { pin: { hostId, hostName, hostScore, guestId, guestName, guestScore, status, moves: [], lastUpdate, hostStone, guestStone, hostTimeout, guestTimeout } }
const waitingPollers = {}; // 클라이언트 대기 요청 대기열

const server = http.createServer((req, res) => {
    // 1) API 라우팅 처리
    if (req.url.startsWith('/api/')) {
        const corsHeaders = {
            'Content-Type': 'application/json',
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Methods': 'OPTIONS, POST, GET',
            'Access-Control-Allow-Headers': 'Content-Type'
        };

        if (req.method === 'OPTIONS') {
            res.writeHead(204, corsHeaders);
            res.end();
            return;
        }

        res.writeHead(200, corsHeaders);

        const urlObj = new URL(req.url, `http://${req.headers.host}`);
        const action = urlObj.pathname.replace('/api/', '');

        if (req.method === 'POST') {
            let body = '';
            req.setEncoding('utf8');
            req.on('data', chunk => { body += chunk; });
            req.on('end', () => {
                let data = {};
                try {
                    data = JSON.parse(body);
                } catch(e) {
                    console.error("JSON parse error:", e);
                    res.end(JSON.stringify({ success: false, message: 'Bad Request' }));
                    return;
                }

                if (action === 'create') {
                    const pin = String(Math.floor(100000 + Math.random() * 900000));
                    activeRooms[pin] = {
                        pin: pin,
                        hostId: data.hostId,
                        hostName: data.hostName,
                        hostScore: data.hostScore,
                        guestId: null,
                        guestName: '',
                        guestScore: null,
                        status: 'waiting',
                        moves: [],
                        lastUpdate: Date.now()
                    };
                    res.end(JSON.stringify({ success: true, pin }));
                } 
                else if (action === 'join') {
                    const room = activeRooms[data.pin];
                    console.log('Join attempt: PIN=', data.pin, 'room exists:', !!room, 'status:', room?.status);
                    if (room && room.status === 'waiting') {
                        room.guestId = data.guestId;
                        room.guestName = data.guestName;
                        room.guestScore = data.guestScore;
                        room.status = 'playing';
                        
                        room.hostStone = Math.random() < 0.5 ? 'B' : 'W';
                        room.guestStone = room.hostStone === 'B' ? 'W' : 'B';
                        room.lastUpdate = Date.now();
                        
                        console.log('Join succeeded: PIN=', data.pin);
                        res.end(JSON.stringify({ success: true, room }));
                    } else {
                        console.log('Join failed: PIN=', data.pin, 'room exists:', !!room, 'status:', room?.status);
                        res.end(JSON.stringify({ success: false, message: '방이 없거나 이미 게임이 시작되었습니다.' }));
                    }
                }
                else if (action === 'move') {
                    const room = activeRooms[data.pin];
                    if (room) {
                        room.moves.push({
                            x: data.x,
                            y: data.y,
                            stone: data.stone,
                            senderId: data.senderId
                        });
                        room.lastUpdate = Date.now();
                        res.end(JSON.stringify({ success: true }));
                    } else {
                        res.end(JSON.stringify({ success: false }));
                    }
                }
                else if (action === 'leave') {
                    const room = activeRooms[data.pin];
                    if (room) {
                        room.status = 'left';
                        room.lastUpdate = Date.now();
                        res.end(JSON.stringify({ success: true }));
                    } else {
                        res.end(JSON.stringify({ success: false }));
                    }
                }
                else if (action === 'timeout') {
                    const room = activeRooms[data.pin];
                    if (room) {
                        room.moves.push({
                            type: 'timeout',
                            senderId: data.senderId
                        });
                        room.lastUpdate = Date.now();
                        res.end(JSON.stringify({ success: true }));
                    } else {
                        res.end(JSON.stringify({ success: false }));
                    }
                } else {
                    res.end(JSON.stringify({ success: false, message: 'Unknown action' }));
                }
            });
        } 
        else if (req.method === 'GET') {
            const pin = urlObj.searchParams.get('pin');
            const room = activeRooms[pin];
            if (room) {
                res.end(JSON.stringify({ success: true, room }));
            } else {
                res.end(JSON.stringify({ success: false, message: 'Room not found' }));
            }
        } else {
            res.end(JSON.stringify({ success: false, message: 'Method not allowed' }));
        }
        return;
    }

    // 2) 정적 파일 서빙
    let filePath = '.' + req.url;
    if (filePath === './') {
        filePath = './index.html';
    }

    const extname = String(path.extname(filePath)).toLowerCase();
    const contentType = MIME_TYPES[extname] || 'application/octet-stream';

    fs.readFile(filePath, (error, content) => {
        if (error) {
            if(error.code == 'ENOENT') {
                res.writeHead(404, { 'Content-Type': 'text/html' });
                res.end('<h1>404 Not Found</h1>', 'utf-8');
            } else {
                res.writeHead(500);
                res.end('Sorry, check with the site admin for error: '+error.code+' ..\n');
            }
        } else {
            res.writeHead(200, { 'Content-Type': contentType });
            res.end(content, 'utf-8');
        }
    });
});

server.listen(PORT, () => {
    console.log(`Server running at http://localhost:${PORT}/`);
});
