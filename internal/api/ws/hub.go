package ws

import (
	"encoding/json"
	"sync"
)

type Subscriber struct {
	ServerID string
	Ch       chan []byte
}

// Hub multiplexes live console lines, container stats, and Proxlane tunnel state events to subscribed WebSocket clients.
type Hub struct {
	mu   sync.RWMutex
	subs map[string]map[*Subscriber]struct{}
}

func NewHub() *Hub {
	return &Hub{
		subs: make(map[string]map[*Subscriber]struct{}),
	}
}

func (h *Hub) Subscribe(serverID string) *Subscriber {
	sub := &Subscriber{
		ServerID: serverID,
		Ch:       make(chan []byte, 128),
	}
	h.mu.Lock()
	if h.subs[serverID] == nil {
		h.subs[serverID] = make(map[*Subscriber]struct{})
	}
	h.subs[serverID][sub] = struct{}{}
	h.mu.Unlock()
	return sub
}

func (h *Hub) Unsubscribe(sub *Subscriber) {
	h.mu.Lock()
	if m, ok := h.subs[sub.ServerID]; ok {
		delete(m, sub)
		if len(m) == 0 {
			delete(h.subs, sub.ServerID)
		}
	}
	h.mu.Unlock()
	close(sub.Ch)
}

func (h *Hub) BroadcastJSON(serverID string, payload any) {
	raw, err := json.Marshal(payload)
	if err != nil {
		return
	}
	h.mu.RLock()
	defer h.mu.RUnlock()
	for sub := range h.subs[serverID] {
		select {
		case sub.Ch <- raw:
		default:
			// Drop oldest frame if slow client falls behind to prevent memory bloat
		}
	}
}
