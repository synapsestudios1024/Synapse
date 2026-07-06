// Vercel Serverless Function to replace server.js using memory cache (with automatic cleanup)
// Note: In-memory store works per-serverless execution container instance.
// For fully multi-region production, Vercel KV or redis is recommended,
// but for standard light multi-tab/multi-device, this in-memory strategy is standard and ready.

const activeRooms = {}; // { pin: room }

// Clean up rooms older than 30 minutes to manage memory usage
setInterval(() => {
    const now = Date.now();
    for (const pin in activeRooms) {
        if (now - activeRooms[pin].lastUpdate > 1800000) {
            delete activeRooms[pin];
        }
    }
}, 300000);

module.exports = (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'OPTIONS, POST, GET');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
    }

    const action = req.query[0] || req.url.split('?')[0].split('/').pop();

    if (req.method === 'POST') {
        const data = req.body || {};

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
            return res.status(200).json({ success: true, pin });
        } 
        
        if (action === 'join') {
            const room = activeRooms[data.pin];
            if (room && room.status === 'waiting') {
                room.guestId = data.guestId;
                room.guestName = data.guestName;
                room.guestScore = data.guestScore;
                room.status = 'playing';
                
                room.hostStone = Math.random() < 0.5 ? 'B' : 'W';
                room.guestStone = room.hostStone === 'B' ? 'W' : 'B';
                room.lastUpdate = Date.now();
                
                return res.status(200).json({ success: true, room });
            } else {
                return res.status(200).json({ success: false, message: '방이 없거나 이미 게임이 시작되었습니다.' });
            }
        }

        if (action === 'move') {
            const room = activeRooms[data.pin];
            if (room) {
                room.moves.push({
                    x: data.x,
                    y: data.y,
                    stone: data.stone,
                    senderId: data.senderId
                });
                room.lastUpdate = Date.now();
                return res.status(200).json({ success: true });
            }
            return res.status(200).json({ success: false });
        }

        if (action === 'leave') {
            const room = activeRooms[data.pin];
            if (room) {
                room.status = 'left';
                room.lastUpdate = Date.now();
                return res.status(200).json({ success: true });
            }
            return res.status(200).json({ success: false });
        }

        if (action === 'timeout') {
            const room = activeRooms[data.pin];
            if (room) {
                room.moves.push({
                    type: 'timeout',
                    senderId: data.senderId
                });
                room.lastUpdate = Date.now();
                return res.status(200).json({ success: true });
            }
            return res.status(200).json({ success: false });
        }

        return res.status(404).json({ success: false, message: 'Unknown action' });
    } 
    
    if (req.method === 'GET') {
        if (action === 'get') {
            const pin = req.query.pin;
            const room = activeRooms[pin];
            if (room) {
                return res.status(200).json({ success: true, room });
            }
            return res.status(200).json({ success: false, message: 'Room not found' });
        }
    }

    return res.status(405).json({ success: false, message: 'Method not allowed' });
};
