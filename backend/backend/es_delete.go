package backend

import (
	"context"

	"github.com/olivere/elastic/v7"
)

// DeleteFromES deletes every document in index that matches query and
// returns how many documents were deleted.
func (backend *ElasticsearchBackend) DeleteFromES(query elastic.Query, index string) (int64, error) {
	result, err := backend.client.DeleteByQuery().
		Index(index).
		Query(query).
		Refresh("true").
		Pretty(true).
		Do(context.Background())
	if err != nil {
		return 0, err
	}
	return result.Deleted, nil
}
