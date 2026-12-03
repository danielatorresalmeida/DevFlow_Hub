package com.devflowhub.backend.demo;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.core.env.Environment;
import org.springframework.http.HttpMethod;
import org.springframework.security.web.authentication.AnonymousAuthenticationFilter;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.SecurityFilterChain;

/** Closed by default; local HTTP validation requires a separate explicit switch. */
@Configuration(proxyBeanMethods = false)
@Profile({"demo-validation", "demo-hosted"})
class DemoClosedSecurityConfiguration {
    @Bean
    SecurityFilterChain demoClosedSecurityFilterChain(HttpSecurity http, Environment env,
                                                     DemoSessionAccess sessions) throws Exception {
        http
                .csrf(AbstractHttpConfigurer::disable)
                .formLogin(AbstractHttpConfigurer::disable)
                .httpBasic(AbstractHttpConfigurer::disable)
                .logout(AbstractHttpConfigurer::disable)
                .requestCache(AbstractHttpConfigurer::disable)
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS));
        if (env.getProperty("app.demo.http.enabled", Boolean.class, false)) {
            http.addFilterBefore(new DemoLocalHttpFilter(sessions), AnonymousAuthenticationFilter.class)
                    .authorizeHttpRequests(authorize -> authorize
                            .requestMatchers(HttpMethod.POST, "/api/demo/session").permitAll()
                            .anyRequest().authenticated());
        } else {
            http.authorizeHttpRequests(authorize -> authorize.anyRequest().denyAll());
        }
        return http.build();
    }
}
