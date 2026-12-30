package main

import (
	"context"
	"testing"
	"time"
)

// TestSeriesEpisodeCovers loads a series through SeriesDetail and prints the
// cover URL of every episode.
//
// Run with: go test ./core/cmd/hongguotv -run TestSeriesEpisodeCovers -v
func TestSeriesEpisodeCovers(t *testing.T) {
	const seriesID = "7717144511784176702"

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	detail, err := newHongguoClient().SeriesDetail(ctx, seriesID)
	if err != nil {
		t.Fatalf("SeriesDetail failed: %v", err)
	}
	if detail.SeriesID != seriesID {
		t.Fatalf("series identity mismatch: got %q want %q", detail.SeriesID, seriesID)
	}

	t.Logf("series=%s title=%q episodes=%d", seriesID, detail.Title, len(detail.Episodes))
	missing := 0
	for _, ep := range detail.Episodes {
		if ep.CoverURL == "" {
			missing++
		}
		t.Logf("episode=%d vid=%s cover=%s", ep.Index, ep.VideoID, ep.CoverURL)
	}
	t.Logf("total=%d with_cover=%d missing=%d", len(detail.Episodes), len(detail.Episodes)-missing, missing)
}
