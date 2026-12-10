package handler

import (
	"errors"
	"fmt"
	"net/http"

	"networkai/service"

	jwt "github.com/form3tech-oss/jwt-go"
	"github.com/gorilla/mux"
)

func deleteHandler(w http.ResponseWriter, r *http.Request) {
	fmt.Println("Received one request for delete")

	token := r.Context().Value("user")
	claims := token.(*jwt.Token).Claims
	username := claims.(jwt.MapClaims)["username"].(string)
	id := mux.Vars(r)["id"]

	err := service.DeletePost(id, username)
	switch {
	case err == nil:
		fmt.Println("Post is deleted successfully")
		w.WriteHeader(http.StatusOK)
	case errors.Is(err, service.ErrPostNotFound):
		http.Error(w, "Post not found", http.StatusNotFound)
	case errors.Is(err, service.ErrNotPostOwner):
		http.Error(w, "You can only delete your own posts", http.StatusForbidden)
	default:
		http.Error(w, "Failed to delete post from backend", http.StatusInternalServerError)
		fmt.Printf("Failed to delete post from backend %v\n", err)
	}
}
