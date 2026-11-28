package com.driveease.user.controller;

import com.driveease.user.entity.User;
import com.driveease.user.repository.UserRepository;
import com.driveease.user.security.JwtUtil;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.web.bind.annotation.*;

import java.time.OffsetDateTime;
import java.util.*;

@RestController
@CrossOrigin(origins = "*")
public class AuthController {

    private final UserRepository userRepository;
    private final JwtUtil jwtUtil;
    private final BCryptPasswordEncoder passwordEncoder = new BCryptPasswordEncoder();

    public AuthController(UserRepository userRepository, JwtUtil jwtUtil) {
        this.userRepository = userRepository;
        this.jwtUtil = jwtUtil;
    }

    private Map<String, Object> sanitizeUser(User u) {
        Map<String, Object> map = new LinkedHashMap<>();
        String fullName = ((u.getFirstName() != null ? u.getFirstName() : "") + " " +
                (u.getLastName() != null ? u.getLastName() : "")).trim();
        map.put("id", u.getId());
        map.put("userId", u.getId());
        map.put("email", u.getEmail());
        map.put("firstName", u.getFirstName());
        map.put("lastName", u.getLastName());
        map.put("name", fullName.isEmpty() ? u.getEmail() : fullName);
        map.put("role", u.getRole());
        map.put("phone", u.getPhoneNumber() != null ? u.getPhoneNumber() : "");
        map.put("phoneNumber", u.getPhoneNumber() != null ? u.getPhoneNumber() : "");
        map.put("businessName", u.getBusinessName() != null ? u.getBusinessName() : "");
        map.put("gstin", u.getGstin() != null ? u.getGstin() : "");
        map.put("address", u.getAddress() != null ? u.getAddress() : "");
        map.put("driverLicenseNumber", u.getDriverLicenseNumber() != null ? u.getDriverLicenseNumber() : "");
        map.put("source", u.getSource());
        map.put("createdBy", u.getCreatedBy());
        map.put("createdAt", u.getCreatedAt() != null ? u.getCreatedAt().toString() : OffsetDateTime.now().toString());
        map.put("registrationDate", u.getCreatedAt() != null ? u.getCreatedAt().toString() : OffsetDateTime.now().toString());
        map.put("accountStatus", "ACTIVE");
        return map;
    }

    private ResponseEntity<?> register(Map<String, String> body, String forcedRole, String source, String createdBy) {
        String name = body.getOrDefault("name", "").trim();
        String firstName = body.getOrDefault("firstName", "").trim();
        String lastName = body.getOrDefault("lastName", "").trim();
        String candidateName = !name.isEmpty() ? name : (firstName + " " + lastName).trim();
        if (candidateName.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("status", 400, "message", "Name is required."));
        }
        String email = body.getOrDefault("email", "").toLowerCase().trim();
        if (!email.matches("^[^\\s@]+@(gmail|outlook|driveease)\\.com$")) {
            return ResponseEntity.badRequest().body(Map.of("status", 400, "message", "Email must be a valid @gmail.com or @outlook.com address."));
        }
        String password = body.getOrDefault("password", "");
        if (password.length() < 6) {
            return ResponseEntity.badRequest().body(Map.of("status", 400, "message", "Password must be at least 6 characters long."));
        }
        if (userRepository.findByEmailIgnoreCase(email).isPresent()) {
            return ResponseEntity.status(HttpStatus.CONFLICT).body(Map.of("status", 409, "message", "Account already exists, please log in"));
        }

        String[] parts = candidateName.split(" ", 2);
        User u = new User();
        u.setId("u-" + System.currentTimeMillis());
        u.setEmail(email);
        u.setPasswordHash(passwordEncoder.encode(password));
        u.setFirstName(parts[0]);
        u.setLastName(parts.length > 1 ? parts[1] : "");
        u.setRole(forcedRole);
        u.setPhoneNumber(body.getOrDefault("phone", body.getOrDefault("phoneNumber", "")));
        u.setAddress(body.getOrDefault("address", ""));
        u.setDriverLicenseNumber(body.getOrDefault("driverLicenseNumber", ""));
        u.setBusinessName(body.getOrDefault("businessName", ""));
        u.setCompanyName(body.getOrDefault("businessName", ""));
        u.setGstin(body.getOrDefault("gstin", ""));
        u.setSource(source);
        u.setCreatedBy(createdBy);
        u.setCreatedAt(OffsetDateTime.now());
        userRepository.save(u);

        String token = jwtUtil.generateToken(u);
        return ResponseEntity.status(HttpStatus.CREATED).body(Map.of(
                "tokenType", "Bearer",
                "accessToken", token,
                "token", token,
                "expiresIn", 86400,
                "user", sanitizeUser(u)
        ));
    }

    private ResponseEntity<?> login(Map<String, String> body, String expectedRole) {
        String email = body.getOrDefault("email", "").toLowerCase().trim();
        String password = body.getOrDefault("password", "");
        Optional<User> opt = userRepository.findByEmailIgnoreCase(email);
        if (opt.isEmpty()) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body(Map.of("status", 401, "message", "Invalid email or password."));
        }
        User u = opt.get();
        if (!passwordEncoder.matches(password, u.getPasswordHash()) && !password.equals(u.getPasswordHash())) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body(Map.of("status", 401, "message", "Invalid email or password."));
        }
        if (expectedRole != null && !expectedRole.equalsIgnoreCase(u.getRole())) {
            return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of("status", 403, "message", "Access denied for role " + u.getRole()));
        }
        String token = jwtUtil.generateToken(u);
        return ResponseEntity.ok(Map.of(
                "tokenType", "Bearer",
                "accessToken", token,
                "token", token,
                "expiresIn", 86400,
                "user", sanitizeUser(u)
        ));
    }

    @PostMapping({"/api/customer/register", "/api/v1/users/customer/register"})
    public ResponseEntity<?> registerCustomer(@RequestBody Map<String, String> body) {
        return register(body, "CUSTOMER", "SELF", null);
    }

    @PostMapping({"/api/customer/login", "/api/v1/users/customer/login"})
    public ResponseEntity<?> loginCustomer(@RequestBody Map<String, String> body) {
        return login(body, "CUSTOMER");
    }

    @PostMapping({"/api/owner/register", "/api/v1/users/owner/register"})
    public ResponseEntity<?> registerOwner(@RequestBody Map<String, String> body) {
        return register(body, "OWNER", "SELF", null);
    }

    @PostMapping({"/api/owner/login", "/api/v1/users/owner/login"})
    public ResponseEntity<?> loginOwner(@RequestBody Map<String, String> body) {
        return login(body, "OWNER");
    }

    @GetMapping({"/api/v1/users/me", "/api/users/me"})
    public ResponseEntity<?> me(@RequestHeader(value = "Authorization", required = false) String authHeader) {
        if (authHeader == null || !authHeader.startsWith("Bearer ")) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body(Map.of("message", "Unauthorized"));
        }
        Map<String, Object> claims = jwtUtil.parseToken(authHeader.substring(7));
        return userRepository.findById(String.valueOf(claims.get("userId")))
                .<ResponseEntity<?>>map(u -> ResponseEntity.ok(sanitizeUser(u)))
                .orElseGet(() -> ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("message", "User not found")));
    }

    @GetMapping({"/api/owner/customers", "/api/v1/owner/customers"})
    public ResponseEntity<?> listCustomers() {
        List<Map<String, Object>> customers = userRepository.findByRoleInOrderByCreatedAtAsc(List.of("CUSTOMER", "USER"))
                .stream().map(this::sanitizeUser).toList();
        return ResponseEntity.ok(Map.of("total", customers.size(), "customers", customers));
    }

    @PostMapping({"/api/owner/customers", "/api/v1/owner/customers"})
    public ResponseEntity<?> createCustomer(@RequestBody Map<String, String> body,
                                            @RequestHeader(value = "X-User-Id", required = false) String ownerId) {
        return register(body, "CUSTOMER", "OWNER_CREATED", ownerId);
    }

    @DeleteMapping({"/api/owner/customers/{id}", "/api/v1/owner/customers/{id}"})
    public ResponseEntity<?> deleteCustomer(@PathVariable String id) {
        if ("u-1002".equals(id)) {
            return ResponseEntity.badRequest().body(Map.of("message", "Cannot delete primary owner account."));
        }
        if (!userRepository.existsById(id)) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("message", "User account not found"));
        }
        userRepository.deleteById(id);
        return ResponseEntity.ok(Map.of("status", 200, "message", "Account deleted successfully", "deletedId", id));
    }

    @GetMapping({"/internal/users/{id}", "/api/v1/internal/users/{id}"})
    public ResponseEntity<?> getUserInternal(@PathVariable String id) {
        return userRepository.findById(id)
                .<ResponseEntity<?>>map(u -> ResponseEntity.ok(sanitizeUser(u)))
                .orElseGet(() -> ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("message", "User not found")));
    }
}

