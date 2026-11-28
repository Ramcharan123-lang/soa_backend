package com.driveease.user.repository;

import com.driveease.user.entity.User;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.List;
import java.util.Optional;

public interface UserRepository extends JpaRepository<User, String> {
    Optional<User> findByEmailIgnoreCase(String email);
    List<User> findByRoleInOrderByCreatedAtAsc(List<String> roles);
}

