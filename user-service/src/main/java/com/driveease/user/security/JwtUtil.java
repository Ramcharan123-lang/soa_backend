package com.driveease.user.security;

import com.driveease.user.entity.User;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Component;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Base64;
import java.util.HashMap;
import java.util.Map;

@Component
public class JwtUtil {
    private static final String JWT_SECRET = "DriveEaseSuperSecretJWTKey2026!";
    private static final long EXPIRATION_MS = 86400000L;
    private static final Base64.Encoder B64_ENC = Base64.getUrlEncoder().withoutPadding();
    private static final Base64.Decoder B64_DEC = Base64.getUrlDecoder();
    private static final ObjectMapper MAPPER = new ObjectMapper();

    private String sign(String data) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(JWT_SECRET.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            return B64_ENC.encodeToString(mac.doFinal(data.getBytes(StandardCharsets.UTF_8)));
        } catch (Exception e) {
            throw new IllegalStateException("Failed to sign JWT", e);
        }
    }

    public String generateToken(User user) {
        try {
            String fullName = ((user.getFirstName() != null ? user.getFirstName() : "") + " " +
                    (user.getLastName() != null ? user.getLastName() : "")).trim();
            long nowSec = System.currentTimeMillis() / 1000L;
            Map<String, Object> header = Map.of("alg", "HS256", "typ", "JWT");
            Map<String, Object> claims = new HashMap<>();
            claims.put("userId", user.getId());
            claims.put("email", user.getEmail());
            claims.put("role", user.getRole());
            claims.put("firstName", user.getFirstName());
            claims.put("lastName", user.getLastName());
            claims.put("name", fullName);
            claims.put("sub", user.getId());
            claims.put("iat", nowSec);
            claims.put("exp", nowSec + (EXPIRATION_MS / 1000L));

            String h = B64_ENC.encodeToString(MAPPER.writeValueAsBytes(header));
            String p = B64_ENC.encodeToString(MAPPER.writeValueAsBytes(claims));
            String sig = sign(h + "." + p);
            return h + "." + p + "." + sig;
        } catch (Exception e) {
            throw new IllegalStateException("Failed to generate JWT", e);
        }
    }

    public Map<String, Object> parseToken(String token) {
        try {
            String[] parts = token.split("\\.");
            if (parts.length != 3) {
                throw new IllegalArgumentException("Invalid JWT format");
            }
            String expectedSig = sign(parts[0] + "." + parts[1]);
            if (!MessageDigest.isEqual(expectedSig.getBytes(StandardCharsets.UTF_8), parts[2].getBytes(StandardCharsets.UTF_8))) {
                throw new IllegalArgumentException("Invalid JWT signature");
            }
            Map<String, Object> claims = MAPPER.readValue(B64_DEC.decode(parts[1]), new TypeReference<>() {});
            Object expObj = claims.get("exp");
            if (expObj instanceof Number n && (System.currentTimeMillis() / 1000L) > n.longValue()) {
                throw new IllegalArgumentException("JWT expired");
            }
            return claims;
        } catch (Exception e) {
            throw new IllegalArgumentException("Invalid JWT", e);
        }
    }
}

