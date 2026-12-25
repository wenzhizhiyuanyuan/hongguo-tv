package custom

// state.go — 偏好、计数、同集去重表、日志环与同集 key 提取。
//
// 约定：
//   - prefer 初始 0 = A（内置优先，用户明确要求），1 = B（native .so 真签名）；
//   - 同集去重表 TTL 10 分钟、容量 256；每次 B 尝试 / 令牌刷新 / A 回退累计耗时，
//     超过 4s 额外预算后不再做任何额外尝试。

import (
	"bytes"
	"encoding/json"
	"net/http"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const (
	signerVersion = "customsign-1"

	trialTTL         = 10 * time.Minute
	trialMaxEntries  = 256
	extraBudget      = 4 * time.Second
	refreshMinPeriod = 60 * time.Second
	recentLogLimit   = 50
	keyBodyLimit     = 64 << 10
)

// signedHeaderNames 是签名器负责替换的 6 个请求头（小写）。
var signedHeaderNames = []string{"x-gorgon", "x-medusa", "x-helios", "x-khronos", "x-argus", "x-ladon"}

type trialInfo struct {
	mu         sync.Mutex
	triedA     bool
	triedB     bool
	extraSpent time.Duration
	touched    time.Time
}

func (t *trialInfo) markTried(signer byte) {
	t.mu.Lock()
	if signer == 'B' {
		t.triedB = true
	} else {
		t.triedA = true
	}
	t.mu.Unlock()
}

func (t *trialInfo) alreadyTried(signer byte) bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	if signer == 'B' {
		return t.triedB
	}
	return t.triedA
}

func (t *trialInfo) budgetExceeded() bool {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.extraSpent > extraBudget
}

func (t *trialInfo) addSpent(d time.Duration) {
	t.mu.Lock()
	if d > 0 {
		t.extraSpent += d
	}
	t.touched = time.Now()
	t.mu.Unlock()
}

func (t *trialInfo) touch(now time.Time) {
	t.mu.Lock()
	t.touched = now
	t.mu.Unlock()
}

func (t *trialInfo) lastTouched() time.Time {
	t.mu.Lock()
	defer t.mu.Unlock()
	return t.touched
}

type runtimeState struct {
	enabled atomic.Bool
	// prefers 按上游接口 path 独立记录偏好：true = B（默认 false = A）。
	// 不同接口的失败/成功互不影响，避免一个接口把其它接口的偏好带偏。
	preferMu     sync.Mutex
	prefers      map[string]bool
	nativeReady  atomic.Bool
	tokenPresent atomic.Bool

	emptyBuiltin atomic.Int64
	emptyNative  atomic.Int64
	resignErr    atomic.Int64

	lastRefresh   atomic.Int64 // UnixMilli
	refreshAtMu   sync.Mutex
	lastRefreshAt string

	trialsMu sync.Mutex
	trials   map[string]*trialInfo

	logMu  sync.Mutex
	recent []string

	configMu sync.RWMutex
	dataDir  string

	cfgMu     sync.RWMutex
	cfg       signerConfig
	cfgLoaded bool
}

func newRuntimeState() *runtimeState {
	return &runtimeState{trials: map[string]*trialInfo{}}
}

func (s *runtimeState) preferCharFor(path string) byte {
	s.preferMu.Lock()
	preferB := s.prefers[path]
	s.preferMu.Unlock()
	if preferB {
		return 'B'
	}
	return 'A'
}

func (s *runtimeState) setPreferFor(path string, signer byte) {
	s.preferMu.Lock()
	if s.prefers == nil {
		s.prefers = map[string]bool{}
	}
	if signer == 'B' {
		s.prefers[path] = true
	} else {
		delete(s.prefers, path)
	}
	s.preferMu.Unlock()
}

func (s *runtimeState) prefersSnapshot() map[string]string {
	s.preferMu.Lock()
	defer s.preferMu.Unlock()
	out := map[string]string{}
	for _, entry := range whitelistEntries {
		if s.prefers[entry.Path] {
			out[entry.Path] = "B"
		} else {
			out[entry.Path] = "A"
		}
	}
	return out
}

func (s *runtimeState) canRefresh(now time.Time) bool {
	last := s.lastRefresh.Load()
	if last == 0 {
		return true
	}
	return now.Sub(time.UnixMilli(last)) >= refreshMinPeriod
}

func (s *runtimeState) markRefresh(now time.Time) {
	s.lastRefresh.Store(now.UnixMilli())
	s.refreshAtMu.Lock()
	s.lastRefreshAt = now.UTC().Format(time.RFC3339)
	s.refreshAtMu.Unlock()
}

func (s *runtimeState) refreshAt() string {
	s.refreshAtMu.Lock()
	defer s.refreshAtMu.Unlock()
	return s.lastRefreshAt
}

func (s *runtimeState) pushRecent(line string) {
	s.logMu.Lock()
	s.recent = append(s.recent, line)
	if len(s.recent) > recentLogLimit {
		s.recent = append([]string(nil), s.recent[len(s.recent)-recentLogLimit:]...)
	}
	s.logMu.Unlock()
}

func (s *runtimeState) recentLogs() []string {
	s.logMu.Lock()
	defer s.logMu.Unlock()
	out := make([]string, len(s.recent))
	copy(out, s.recent)
	return out
}

// trial 返回该集在本进程内的去重记录（不存在则创建）。
func (s *runtimeState) trial(key string) *trialInfo {
	now := time.Now()
	s.trialsMu.Lock()
	defer s.trialsMu.Unlock()
	if s.trials == nil {
		s.trials = map[string]*trialInfo{}
	}
	if existing, ok := s.trials[key]; ok {
		if now.Sub(existing.lastTouched()) < trialTTL {
			existing.touch(now)
			return existing
		}
		delete(s.trials, key)
	}
	if len(s.trials) >= trialMaxEntries {
		for k, item := range s.trials {
			if now.Sub(item.lastTouched()) >= trialTTL {
				delete(s.trials, k)
			}
		}
		for len(s.trials) >= trialMaxEntries {
			var oldestKey string
			var oldest time.Time
			for k, item := range s.trials {
				t := item.lastTouched()
				if oldestKey == "" || t.Before(oldest) {
					oldestKey, oldest = k, t
				}
			}
			if oldestKey == "" {
				break
			}
			delete(s.trials, oldestKey)
		}
	}
	entry := &trialInfo{touched: now}
	s.trials[key] = entry
	return entry
}

// ---- 白名单 ----

// whitelistEntry 描述一个受控上游接口；DefaultNative 为该接口的外置签名默认开关。
type whitelistEntry struct {
	Path          string
	Hosts         []string
	DefaultNative bool
}

// whitelistEntries 顺序即调试设置页展示顺序。
// 实测：video_detail/v1 与 video_tab 外置签名有效，默认开；其余默认关（preload 与
// multi_video_detail/player/v1 实测外置无效，multi_video_model 两条未验证）。
var whitelistEntries = []whitelistEntry{
	{Path: "/novel/player/multi_video_detail/preload/v1", Hosts: []string{"api5-normal-sinfonlineb.fqnovel.com"}},
	{Path: "/novel/player/video_detail/v1/", Hosts: []string{"api5-normal-sinfonlineb.fqnovel.com"}, DefaultNative: true},
	{Path: "/novel/player/multi_video_detail/player/v1", Hosts: []string{"api5-normal-sinfonlineb.fqnovel.com"}},
	{Path: "/novel/player/multi_video_model/v1/", Hosts: []string{"api5-normal-lq.fqnovel.com", "api5-normal-hl.fqnovel.com", "api5-normal-sinfonlineb.fqnovel.com"}},
	{Path: "/novel/player/multi_video_model/player/v1", Hosts: []string{"api5-normal-sinfonlineb.fqnovel.com", "api5-normal-sinfonlinea.fqnovel.com"}},
	{Path: "/reading/bookapi/video_tab/multi_video_model/v1/", Hosts: []string{"api5-normal-sinfonlineb.fqnovel.com"}, DefaultNative: true},
}

// whitelist 按上游 URL 的 host + path 精确匹配（忽略 scheme）。
var whitelist = buildWhitelist()

func buildWhitelist() map[string]map[string]struct{} {
	out := map[string]map[string]struct{}{}
	for _, entry := range whitelistEntries {
		for _, host := range entry.Hosts {
			paths, ok := out[host]
			if !ok {
				paths = map[string]struct{}{}
				out[host] = paths
			}
			paths[entry.Path] = struct{}{}
		}
	}
	return out
}

func whitelistedHostPath(host, path string) bool {
	paths, ok := whitelist[strings.ToLower(host)]
	if !ok {
		return false
	}
	_, hit := paths[path]
	return hit
}

func knownWhitelistPath(path string) bool {
	for _, entry := range whitelistEntries {
		if entry.Path == path {
			return true
		}
	}
	return false
}

// ---- 同集 key ----

// trialKey 提取同集归并键：
// query vid → query series_id → 请求体 JSON（≤64KB）mixed_video_id_map / series_id / video_id → path:<path>
func trialKey(req *http.Request, body []byte) string {
	if req != nil && req.URL != nil {
		query := req.URL.Query()
		if v := strings.TrimSpace(query.Get("vid")); v != "" {
			return "vid:" + v
		}
		if v := strings.TrimSpace(query.Get("series_id")); v != "" {
			return "series:" + v
		}
	}
	if id := bodyKey(body); id != "" {
		return id
	}
	if req != nil && req.URL != nil {
		return "path:" + req.URL.Path
	}
	return "path:"
}

func bodyKey(body []byte) string {
	if len(body) == 0 || len(body) > keyBodyLimit {
		return ""
	}
	trimmed := bytes.TrimSpace(body)
	if len(trimmed) == 0 || trimmed[0] != '{' {
		return ""
	}
	var doc map[string]json.RawMessage
	if json.Unmarshal(trimmed, &doc) != nil {
		return ""
	}
	if raw, ok := doc["mixed_video_id_map"]; ok {
		if v := jsonValueString(raw, 0); v != "" {
			return "mixed:" + v
		}
	}
	if raw, ok := doc["series_id"]; ok {
		if v := jsonValueString(raw, 0); v != "" {
			return "series:" + v
		}
	}
	if raw, ok := doc["video_id"]; ok {
		if v := jsonValueString(raw, 0); v != "" {
			return "video:" + v
		}
	}
	return ""
}

// jsonValueString 取 JSON 值的第一个标量（对象按键名排序保证确定性）。
func jsonValueString(raw json.RawMessage, depth int) string {
	if depth > 8 {
		return ""
	}
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 {
		return ""
	}
	switch trimmed[0] {
	case '"':
		var text string
		if json.Unmarshal(trimmed, &text) == nil {
			return strings.TrimSpace(text)
		}
	case '[':
		var list []json.RawMessage
		if json.Unmarshal(trimmed, &list) == nil {
			for _, item := range list {
				if v := jsonValueString(item, depth+1); v != "" {
					return v
				}
			}
		}
	case '{':
		var obj map[string]json.RawMessage
		if json.Unmarshal(trimmed, &obj) == nil {
			keys := make([]string, 0, len(obj))
			for k := range obj {
				keys = append(keys, k)
			}
			sort.Strings(keys)
			for _, k := range keys {
				if v := jsonValueString(obj[k], depth+1); v != "" {
					return v
				}
			}
		}
	case 'n':
		return ""
	default:
		return string(trimmed)
	}
	return ""
}
