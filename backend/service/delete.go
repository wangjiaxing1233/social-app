package service

import (
	"errors"

	"networkai/backend"
	"networkai/constants"
	"networkai/model"

	"github.com/olivere/elastic/v7"
)

var (
	// ErrPostNotFound means no post has the given id.
	ErrPostNotFound = errors.New("post not found")
	// ErrNotPostOwner means the post exists but belongs to another user.
	ErrNotPostOwner = errors.New("post belongs to another user")
)

// DeletePost deletes the post only when it exists and belongs to user.
func DeletePost(id string, user string) error {
	var post model.Post
	found, _, _, err := backend.ESBackend.GetFromES(constants.POST_INDEX, id, &post)
	if err != nil {
		return err
	}
	if !found {
		return ErrPostNotFound
	}
	if post.User != user {
		return ErrNotPostOwner
	}

	// Keep the owner check in the delete query too, so the delete stays safe
	// even if the post changed between the read and the delete.
	query := elastic.NewBoolQuery()
	query.Must(elastic.NewTermQuery("id", id))
	query.Must(elastic.NewTermQuery("user", user))

	deleted, err := backend.ESBackend.DeleteFromES(query, constants.POST_INDEX)
	if err != nil {
		return err
	}
	if deleted == 0 {
		// Another request deleted it first.
		return ErrPostNotFound
	}
	return nil
}
